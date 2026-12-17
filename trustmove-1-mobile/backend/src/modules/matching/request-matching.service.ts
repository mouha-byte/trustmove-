import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import { SupabaseService } from '../../database/supabase.service.js';
import { EmailService } from '../email/email.service.js';
import { EmailDeliveryResult, EmailStatus, EmailTemplateKey } from '../email/email.types.js';
import { USER_ROLES } from '../../common/auth/roles.js';

/**
 * Smart request → Transitaire matching.
 *
 * Triggered asynchronously by the `transit.request.submitted` event emitted
 * from TransitsService.create(). All failures are isolated: a matching or
 * email error must never affect request submission.
 *
 * Mandatory eligibility (a provider must satisfy ALL of these):
 *  - provider_profiles.verification_status = 'APPROVED'
 *  - users.role = TRANSITAIRE, users.status = 'ACTIVE', not soft-deleted
 *  - users.email present
 *  - at least one active provider_services row whose service_type kind is
 *    compatible with the request kind ('any'-kind services match everything)
 *  - no existing request_provider_matches row for this request/provider
 *
 * Relevance signals (explainable, stored in match_reason):
 *  - geographic coverage via professional_locations → locations → regions:
 *    exact location (3 pts) > same region (2 pts) > same country (1 pt),
 *    evaluated independently for origin and destination.
 *  - exact service_type_id match (+1 pt).
 *
 * All service-compatible providers are persisted as 'eligible' matches.
 * Only the top `matching.maxEmailRecipients` (default 50) are emailed, in
 * score order, and only when the user's email channel preference allows it.
 */

// Geographic relevance weights — centralized scoring configuration.
const GEO_SCORE = { LOCATION: 3, REGION: 2, COUNTRY: 1 } as const;
const EXACT_SERVICE_SCORE = 1;

// Bounded concurrency for the post-scoring loops: match inserts are
// PostgREST round trips, notification emails are external Brevo calls.
const MATCH_PERSIST_CONCURRENCY = 10;
const MATCH_NOTIFY_CONCURRENCY = 5;

// Requests in these statuses are open to provider offers.
const NOTIFIABLE_STATUSES = new Set([
  'new',
  'pending_offers',
  'has_offers',
]);

type GeoLevel = 'location' | 'region' | 'country' | null;

interface GeoTarget {
  locationId: number | null;
  regionId: number | null;
  country: string | null;
}

interface ProviderGeo {
  locationIds: Set<number>;
  regionIds: Set<number>;
  countries: Set<string>;
}

interface MatchCandidate {
  profile: any;
  user: any;
  score: number;
  matchReason: Record<string, any>;
  matchId?: string;
}

@Injectable()
export class RequestMatchingService {
  private readonly logger = new Logger(RequestMatchingService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly emailService: EmailService,
    private readonly config: ConfigService,
  ) {}

  @OnEvent('transit.request.submitted')
  async handleRequestSubmitted(payload: { requestId?: string }): Promise<void> {
    const requestId = payload?.requestId;
    if (!requestId) return;
    try {
      await this.processRequest(requestId);
    } catch (error) {
      // Never let matching break the request lifecycle.
      this.logger.error(
        `Request matching failed for ${requestId}: ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  /** Public entry point (also usable by tests / future re-processing). */
  async processRequest(requestId: string): Promise<void> {
    const request = await this.supabase.findRequestById(requestId);
    if (!request || request.deleted_at) return;
    if (!NOTIFIABLE_STATUSES.has(request.status)) {
      this.logger.log(
        `Skipping matching for request ${requestId}: status=${request.status}`,
      );
      return;
    }

    // ---- Load reference data (all batched, no per-provider queries) ----
    const [profiles, serviceTypes, existingMatches] = await Promise.all([
      this.supabase.findEligibleProviderProfiles(),
      this.supabase.findAllServiceTypes(),
      this.supabase.findRequestProviderMatches(requestId),
    ]);

    const serviceTypeById = new Map(serviceTypes.map((st) => [st.id, st]));
    const requestKind = (
      serviceTypeById.get(request.service_type_id)?.kind ??
      request.request_type ??
      ''
    )
      .toString()
      .toLowerCase();
    if (!requestKind) {
      this.logger.warn(`Request ${requestId} has no resolvable service kind`);
      return;
    }

    // Provider candidates: approved profiles with an active TRANSITAIRE user.
    const userById = await this.loadEligibleUsers(profiles);
    const candidates = profiles.filter((p: any) => userById.has(p.user_id));
    if (!candidates.length) return;

    const profileIds = candidates.map((p: any) => p.id);
    const [providerServices, providerLocations] = await Promise.all([
      this.supabase.findProviderServicesForProfiles(profileIds),
      this.supabase.findProfessionalLocationsForProfiles(profileIds),
    ]);

    // ---- Service compatibility (mandatory) ----
    const matchedServiceIdsByProfile = new Map<string, number[]>();
    const exactServiceHit = new Set<string>();
    for (const ps of providerServices) {
      const st = serviceTypeById.get(ps.service_type_id);
      if (!st) continue;
      const kind = String(st.kind ?? '').toLowerCase();
      const compatible = kind === requestKind || kind === 'any';
      if (!compatible) continue;
      const list = matchedServiceIdsByProfile.get(ps.provider_profile_id) ?? [];
      list.push(ps.service_type_id);
      matchedServiceIdsByProfile.set(ps.provider_profile_id, list);
      if (
        request.service_type_id != null &&
        ps.service_type_id === request.service_type_id
      ) {
        exactServiceHit.add(ps.provider_profile_id);
      }
    }

    const serviceMatched = candidates.filter((p: any) =>
      matchedServiceIdsByProfile.has(p.id),
    );
    if (!serviceMatched.length) {
      this.logger.log(
        `No service-compatible providers for request ${requestId} (kind=${requestKind})`,
      );
      return;
    }

    // ---- Geography ----
    const locationIds = [
      ...new Set(
        providerLocations
          .map((l: any) => Number(l.location_id))
          .filter((n) => Number.isFinite(n)),
      ),
    ];
    const locations = await this.supabase.findLocationsByIds(locationIds);
    const locationById = new Map(locations.map((l: any) => [Number(l.id), l]));

    const geoByProfile = this.buildProviderGeo(providerLocations, locationById);
    const originTarget = this.requestGeoTarget(
      request,
      'origin',
      locationById,
    );
    const destinationTarget = this.requestGeoTarget(
      request,
      'destination',
      locationById,
    );

    // ---- Existing matches: never reset or duplicate ----
    const alreadyMatched = new Set(
      existingMatches.map((m: any) => m.provider_profile_id),
    );

    // ---- Score every service-compatible provider ----
    const scored: MatchCandidate[] = [];
    for (const profile of serviceMatched) {
      if (alreadyMatched.has(profile.id)) continue;

      const originLevel = this.geoMatchLevel(geoByProfile.get(profile.id), originTarget);
      const destinationLevel = this.geoMatchLevel(
        geoByProfile.get(profile.id),
        destinationTarget,
      );
      const geoScore =
        this.levelScore(originLevel) + this.levelScore(destinationLevel);
      const exactBonus = exactServiceHit.has(profile.id)
        ? EXACT_SERVICE_SCORE
        : 0;

      const matchReason = {
        service_match: true,
        request_kind: requestKind,
        matched_service_type_ids: matchedServiceIdsByProfile.get(profile.id),
        exact_service_match: exactServiceHit.has(profile.id),
        origin_match: originLevel,
        destination_match: destinationLevel,
        geographic_match_level: this.overallGeoLevel(originLevel, destinationLevel),
        matching_criteria: [
          'service_compatibility',
          ...(originLevel ? ['origin_geographic_coverage'] : []),
          ...(destinationLevel ? ['destination_geographic_coverage'] : []),
          ...(exactServiceHit.has(profile.id)
            ? ['exact_service_type']
            : []),
        ],
        score: geoScore + exactBonus,
      };

      scored.push({
        profile,
        user: userById.get(profile.user_id),
        score: geoScore + exactBonus,
        matchReason,
      });
    }

    if (!scored.length) return;

    // Deterministic ranking: score desc, then profile id for stability.
    scored.sort(
      (a, b) =>
        b.score - a.score ||
        String(a.profile.id).localeCompare(String(b.profile.id)),
    );

    // ---- Email opt-out check (channel-level preference) ----
    const optedOut = await this.emailOptedOutUserIds(
      scored.map((c) => c.user.id),
    );

    // ---- Persist matches (eligible) ----
    // Bounded-concurrency chunks: each insert is an HTTP round trip to
    // PostgREST (~hundreds of ms), so a fully sequential loop over dozens
    // of providers would take minutes. Chunked Promise.all keeps order
    // deterministic (persisted order feeds the top-N email selection) while
    // capping simultaneous requests.
    const persisted: MatchCandidate[] = [];
    for (let i = 0; i < scored.length; i += MATCH_PERSIST_CONCURRENCY) {
      const chunk = scored.slice(i, i + MATCH_PERSIST_CONCURRENCY);
      const results = await Promise.all(
        chunk.map(async (candidate) => {
          try {
            const row = await this.supabase.insertRequestProviderMatch({
              request_id: request.id,
              provider_profile_id: candidate.profile.id,
              match_reason: candidate.matchReason,
              status: 'eligible',
            });
            candidate.matchId = row?.id;
            return candidate;
          } catch (error) {
            // Unique-violation race or transient failure: skip this provider,
            // do not fail the whole batch.
            this.logger.warn(
              `Could not persist match for profile ${candidate.profile.id} on request ${requestId}: ${error instanceof Error ? error.message : error}`,
            );
            return null;
          }
        }),
      );
      for (const candidate of results) {
        if (candidate) persisted.push(candidate);
      }
    }

    // ---- Notify top-N by score ----
    const maxRecipients = this.config.get<number>(
      'matching.maxEmailRecipients',
      50,
    );
    const toNotify = persisted
      .filter((c) => !optedOut.has(c.user.id))
      .slice(0, Math.max(1, maxRecipients));

    if (!toNotify.length) return;

    const display = await this.loadDisplayData(request, locationById);

    // notifyProvider swallows its own errors (email + match-status update
    // are both best-effort), so Promise.all cannot reject the batch. A small
    // concurrency cap respects Brevo rate limits while avoiding ~50
    // sequential external round trips.
    for (let i = 0; i < toNotify.length; i += MATCH_NOTIFY_CONCURRENCY) {
      await Promise.all(
        toNotify
          .slice(i, i + MATCH_NOTIFY_CONCURRENCY)
          .map((candidate) =>
            this.notifyProvider(candidate, request, requestKind, {
              regions: display.regions,
              locations: display.locations,
              serviceTypeById,
            }),
          ),
      );
    }

    this.logger.log(
      `Request ${requestId}: ${persisted.length} matches persisted, ${toNotify.length} emails attempted`,
    );
  }

  // ------------------------------------------------------------------
  // Eligibility helpers
  // ------------------------------------------------------------------

  private async loadEligibleUsers(profiles: any[]): Promise<Map<string, any>> {
    const users = await this.supabase.findUsersByIds(
      profiles.map((p: any) => p.user_id),
    );
    const map = new Map<string, any>();
    for (const u of users) {
      if (
        u.role === USER_ROLES.TRANSITAIRE &&
        u.status === 'ACTIVE' &&
        !u.deleted_at &&
        typeof u.email === 'string' &&
        u.email.includes('@')
      ) {
        map.set(u.id, u);
      }
    }
    return map;
  }

  private async emailOptedOutUserIds(userIds: string[]): Promise<Set<string>> {
    try {
      const prefs = await this.supabase.findNotificationPreferencesForUsers(
        userIds,
        'email',
      );
      return new Set(
        prefs
          .filter((p: any) => p.is_enabled === false)
          .map((p: any) => p.user_id),
      );
    } catch (error) {
      // If preferences cannot be read, do not block notifications — but log.
      this.logger.warn(
        `Could not read notification preferences: ${error instanceof Error ? error.message : error}`,
      );
      return new Set();
    }
  }

  // ------------------------------------------------------------------
  // Geographic matching
  // ------------------------------------------------------------------

  private buildProviderGeo(
    providerLocations: any[],
    locationById: Map<number, any>,
  ): Map<string, ProviderGeo> {
    const geo = new Map<string, ProviderGeo>();
    for (const row of providerLocations) {
      const loc = locationById.get(Number(row.location_id));
      if (!loc) continue;
      const entry =
        geo.get(row.provider_profile_id) ??
        ({
          locationIds: new Set<number>(),
          regionIds: new Set<number>(),
          countries: new Set<string>(),
        } satisfies ProviderGeo);
      entry.locationIds.add(Number(loc.id));
      if (loc.region_id != null) entry.regionIds.add(Number(loc.region_id));
      if (loc.country) entry.countries.add(String(loc.country).toUpperCase());
      geo.set(row.provider_profile_id, entry);
    }
    return geo;
  }

  private requestGeoTarget(
    request: any,
    side: 'origin' | 'destination',
    locationById: Map<number, any>,
  ): GeoTarget {
    const locationId = request[`${side}_location_id`];
    const loc = locationId != null ? locationById.get(Number(locationId)) : null;
    const regionId =
      request[`${side}_region_id`] ?? loc?.region_id ?? null;
    const country = request[`${side}_country`] ?? loc?.country ?? null;
    return {
      locationId: locationId != null ? Number(locationId) : null,
      regionId: regionId != null ? Number(regionId) : null,
      country: country ? String(country).toUpperCase() : null,
    };
  }

  private geoMatchLevel(
    providerGeo: ProviderGeo | undefined,
    target: GeoTarget,
  ): GeoLevel {
    if (!providerGeo) return null;
    if (
      target.locationId != null &&
      providerGeo.locationIds.has(target.locationId)
    ) {
      return 'location';
    }
    if (target.regionId != null && providerGeo.regionIds.has(target.regionId)) {
      return 'region';
    }
    if (
      target.country &&
      providerGeo.countries.has(target.country.toUpperCase())
    ) {
      return 'country';
    }
    return null;
  }

  private levelScore(level: GeoLevel): number {
    switch (level) {
      case 'location':
        return GEO_SCORE.LOCATION;
      case 'region':
        return GEO_SCORE.REGION;
      case 'country':
        return GEO_SCORE.COUNTRY;
      default:
        return 0;
    }
  }

  private overallGeoLevel(
    origin: GeoLevel,
    destination: GeoLevel,
  ): string {
    if (origin === 'location' || destination === 'location') return 'location';
    if (origin === 'region' || destination === 'region') return 'region';
    if (origin === 'country' || destination === 'country') return 'country';
    return 'none';
  }

  // ------------------------------------------------------------------
  // Display data + email
  // ------------------------------------------------------------------

  private async loadDisplayData(
    request: any,
    locationById: Map<number, any>,
  ): Promise<{ regions: Map<number, any>; locations: Map<number, any> }> {
    const locationIds = [
      request.origin_location_id,
      request.destination_location_id,
    ]
      .filter((v) => v != null)
      .map(Number);
    const missing = locationIds.filter((id) => !locationById.has(id));
    if (missing.length) {
      const extra = await this.supabase.findLocationsByIds(missing);
      for (const loc of extra) locationById.set(Number(loc.id), loc);
    }

    const regionIds = new Set<number>();
    for (const side of ['origin', 'destination'] as const) {
      const locId = request[`${side}_location_id`];
      const loc = locId != null ? locationById.get(Number(locId)) : null;
      const regionId = request[`${side}_region_id`] ?? loc?.region_id;
      if (regionId != null) regionIds.add(Number(regionId));
    }
    const regions = new Map<number, any>();
    if (regionIds.size) {
      const rows = await this.supabase.findMany<any>('regions', {
        filter: { id: { in: [...regionIds] } },
        pageSize: 1000,
      });
      for (const r of rows.data) regions.set(Number(r.id), r);
    }
    return { regions, locations: locationById };
  }

  private i18n(value: any, lang: string): string {
    if (!value || typeof value !== 'object') return '';
    const pick = (l: string) =>
      typeof value[l] === 'string' ? (value[l] as string).trim() : '';
    return (
      pick(lang) ||
      pick('fr') ||
      pick('en') ||
      pick('ar') ||
      Object.values(value).find((v) => typeof v === 'string' && v.trim()) ||
      ''
    ).toString();
  }

  private placeLabel(
    target: GeoTarget,
    lang: string,
    ctx: { regions: Map<number, any>; locations: Map<number, any> },
  ): string {
    if (target.locationId != null) {
      const loc = ctx.locations.get(target.locationId);
      const name = loc ? this.i18n(loc.name_i18n, lang) : '';
      if (name) return name;
    }
    if (target.regionId != null) {
      const region = ctx.regions.get(target.regionId);
      const name = region ? this.i18n(region.name_i18n, lang) : '';
      if (name) return name;
    }
    return target.country ?? '';
  }

  private formatDate(value: any): string {
    if (!value) return '';
    const s = String(value).slice(0, 10); // YYYY-MM-DD
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
  }

  private truncate(text: string, max = 280): string {
    const clean = text.replace(/\s+/g, ' ').trim();
    return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
  }

  private buildEmailData(
    candidate: MatchCandidate,
    request: any,
    requestKind: string,
    lang: string,
    ctx: {
      regions: Map<number, any>;
      locations: Map<number, any>;
      serviceTypeById: Map<number, any>;
    },
  ): Record<string, string> {
    const profile = candidate.profile;
    const providerName =
      (profile.trade_name ?? '').trim() ||
      (profile.legal_name ?? '').trim() ||
      [candidate.user.first_name, candidate.user.last_name]
        .filter(Boolean)
        .join(' ') ||
      '';

    // Service label: localized service type name, else the request kind label
    // derived from the first active service type of that kind.
    let service = '';
    if (request.service_type_id != null) {
      const st = ctx.serviceTypeById.get(request.service_type_id);
      service = st ? this.i18n(st.name_i18n, lang) : '';
    }
    if (!service) {
      const kindType = [...ctx.serviceTypeById.values()].find(
        (st) => String(st.kind).toLowerCase() === requestKind,
      );
      service = kindType ? this.i18n(kindType.name_i18n, lang) : '';
    }
    if (!service) service = String(request.request_type ?? '');

    const origin = this.placeLabel(
      this.requestGeoTarget(request, 'origin', ctx.locations),
      lang,
      ctx,
    );
    const destination = this.placeLabel(
      this.requestGeoTarget(request, 'destination', ctx.locations),
      lang,
      ctx,
    );

    const weight =
      request.goods_weight != null
        ? `${request.goods_weight}${request.weight_unit ? ` ${request.weight_unit}` : ''}`
        : '';
    const volume =
      request.goods_volume != null
        ? `${request.goods_volume}${request.volume_unit ? ` ${request.volume_unit}` : ''}`
        : '';

    return {
      providerName,
      ref: request.reference_number ?? '',
      service,
      origin,
      destination,
      goods: request.goods_description
        ? this.truncate(String(request.goods_description))
        : '',
      weight,
      volume,
      loadingDate: this.formatDate(request.expected_loading_date),
      deliveryDate: this.formatDate(request.expected_delivery_date),
    };
  }

  private async notifyProvider(
    candidate: MatchCandidate,
    request: any,
    requestKind: string,
    ctx: {
      regions: Map<number, any>;
      locations: Map<number, any>;
      serviceTypeById: Map<number, any>;
    },
  ): Promise<void> {
    const lang = this.resolveLanguage(candidate.user.locale);
    const data = this.buildEmailData(candidate, request, requestKind, lang, ctx);

    let result: EmailDeliveryResult;
    try {
      result = await this.emailService.sendBusinessEmail({
        to: candidate.user.email,
        templateKey: EmailTemplateKey.NEW_REQUEST_OPPORTUNITY,
        language: lang,
        data,
        userId: candidate.user.id,
        relatedEntityType: 'request',
        relatedEntityId: request.id,
        idempotencyKey: `match:${request.id}:${candidate.profile.id}`,
      });
    } catch (error) {
      this.logger.warn(
        `Opportunity email failed for user ${candidate.user.id} on request ${request.id}: ${error instanceof Error ? error.message : error}`,
      );
      return;
    }

    if (result?.status === EmailStatus.SENT && candidate.matchId) {
      try {
        await this.supabase.updateRequestProviderMatch(candidate.matchId, {
          status: 'notified',
          notified_at: new Date().toISOString(),
        });
      } catch (error) {
        this.logger.warn(
          `Could not mark match notified: ${error instanceof Error ? error.message : error}`,
        );
      }
    }
  }

  private resolveLanguage(locale: any): string {
    const l = String(locale ?? '').toLowerCase();
    if (l.startsWith('ar')) return 'ar';
    if (l.startsWith('en')) return 'en';
    return 'fr';
  }
}
