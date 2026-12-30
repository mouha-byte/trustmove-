import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  Optional,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';
import {
  AppCacheService,
  APP_CACHE_TTL,
} from '../../database/app-cache.service.js';
import { USER_ROLES } from '../../common/auth/roles.js';
import { UpgradeToProviderDto } from './dto/upgrade-to-provider.dto.js';
import { memoDeletePrefix } from '../../common/telemetry/request-metrics.js';
import {
  collectDocumentTypeIds,
  loadDocumentTypes,
  toDocumentList,
} from '../documents/document.mapper.js';
import {
  resolveUserName,
  splitFullName,
} from '../../common/utils/user-name.js';

const SUPPORTED_LOCALES = ['fr', 'ar', 'en'];

/** Mobile ZoneId → locations.code mapping (V1 Tunisian intervention zones). */
const ZONE_TO_LOCATION_CODES: Record<string, string[]> = {
  rades: ['port_rades'],
  sousse: ['port_sousse', 'city_sousse'],
  sfax: ['port_sfax', 'city_sfax', 'airport_sfax'],
  carthage: ['airport_tunis', 'city_tunis'],
  monastir: ['port_monastir'],
  poste: ['poste'],
};
const LOCATION_CODE_TO_ZONE: Record<string, string> = Object.entries(
  ZONE_TO_LOCATION_CODES,
).reduce(
  (acc, [zone, codes]) => {
    for (const c of codes) acc[c] = zone;
    return acc;
  },
  {} as Record<string, string>,
);

/** PostgREST "function not found in schema cache" (migration not applied yet). */
function isMissingFunctionError(e: unknown): boolean {
  const msg = String((e as Error)?.message ?? '');
  return /could not find the function|PGRST202|schema cache/i.test(msg);
}

/** Columns that must never leave the API surface. */
const SENSITIVE_USER_COLUMNS = [
  'password_hash',
  'failed_logins',
  'locked_until',
  'last_login_at',
  'status_id',
  'deleted_at',
  'updated_at',
  'pending_email',
  'pending_email_requested_at',
] as const;

function sanitizeUser<T extends Record<string, any>>(user: T): T {
  const clone = { ...user };
  for (const col of SENSITIVE_USER_COLUMNS) delete clone[col];
  return clone;
}

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private supabase: SupabaseService,
    // Optional: unit tests construct the service without the Redis module.
    @Optional() private appCache?: AppCacheService,
  ) {}

  /** users + client_profiles + provider_profiles (+ provider operational data). */
  private async attachProfiles(user: any) {
    if (!user) return user;
    const [clientProfile, providerProfile] = await Promise.all([
      this.supabase.findClientProfileByUserId(user.id),
      this.supabase.findProviderProfileByUserId(user.id),
    ]);
    let enrichedProvider: any = providerProfile;
    if (providerProfile?.id) {
      const [locations, services, documents, allLocations] = await Promise.all([
        this.supabase
          .findProfessionalLocationsWithNames(providerProfile.id)
          .catch(() => []),
        this.supabase.findProviderServices(providerProfile.id).catch(() => []),
        this.supabase.findProviderDocuments(providerProfile.id).catch(() => []),
        this.supabase.findAllLocations().catch(() => []),
      ]);
      const enrichedDocs = await this.enrichProviderDocuments(documents);
      enrichedProvider = this.buildEnrichedProvider(
        providerProfile,
        locations,
        services,
        enrichedDocs,
        allLocations,
      );
    }
    return {
      ...sanitizeUser(user),
      clientProfile,
      providerProfile: enrichedProvider,
    };
  }

  /**
   * Pure enrichment shared by the single-user path (attachProfiles) and the
   * batched list path (findAll): derives zones from meta + location codes and
   * attaches services/operations/locations/providerServices/documents.
   */
  private buildEnrichedProvider(
    providerProfile: any,
    locations: any[],
    services: any[],
    documents: any[],
    allLocations: any[],
  ) {
    const codeById = new Map(
      (allLocations as any[]).map((l) => [l.id, l.code]),
    );
    const meta = this.parseProviderMeta(providerProfile.description);
    const zones = new Set<string>(meta.zones ?? []);
    for (const loc of locations as any[]) {
      const code = codeById.get(loc.location_id) as string | undefined;
      // A place added in the admin has no named zone: its code is the zone.
      if (code) zones.add(LOCATION_CODE_TO_ZONE[code] ?? code);
    }
    return {
      ...providerProfile,
      zones: [...zones],
      services: meta.services ?? [],
      operations: meta.operations ?? [],
      locations: locations as any[],
      providerServices: services as any[],
      documents: documents as any[],
    };
  }

  /**
   * providerProfile.documents must use the same normalized contract as
   * GET /documents?context=provider (documentType, category, fileName,
   * latest-version markers) — the mobile checklist reads it from /users/me.
   */
  private async enrichProviderDocuments(docs: any[]) {
    if (!docs?.length) return docs ?? [];
    const types = await loadDocumentTypes(
      this.supabase,
      collectDocumentTypeIds(docs),
    );
    return toDocumentList(docs, types);
  }

  private parseProviderMeta(description: string | null | undefined): {
    services?: string[];
    zones?: string[];
    operations?: string[];
  } {
    if (!description) return {};
    try {
      const parsed = JSON.parse(description);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // Not JSON — treat as plain description, no meta.
    }
    return {};
  }

  /**
   * Provider self-service profile completion (cahier §7.2.1). Persists trade
   * name, zones (professional_locations + meta), services and marks the
   * registration as submitted for admin review.
   *
   * Idempotent upsert equivalent: the row is created when legitimately missing
   * (e.g. accounts created before self-service completion existed) and updated
   * when it already exists — never duplicated. The owner is derived
   * exclusively from the authenticated user; the request body never carries a
   * user ID. A newly created profile enters PENDING review: self-service
   * submission never auto-approves a profile, and an existing profile's
   * verification_status (PENDING/REJECTED/APPROVED) is left untouched on
   * update, per the existing admin-driven verification rules.
   */
  async updateProviderProfile(userId: string, body: any) {
    const user = await this.supabase.findAuthUserById(userId);
    if (!user || user.deleted_at)
      throw new NotFoundException('Utilisateur introuvable');
    if (user.role !== USER_ROLES.TRANSITAIRE) {
      throw new ForbiddenException('Réservé aux comptes professionnels');
    }

    if (body.company !== undefined) {
      if (typeof body.company !== 'string' || !body.company.trim()) {
        throw new BadRequestException("Nom d'entreprise requis");
      }
    }
    if (body.companyName !== undefined) {
      if (typeof body.companyName !== 'string' || !body.companyName.trim()) {
        throw new BadRequestException("Nom d'entreprise requis");
      }
      if (body.companyName.trim().length > 255) {
        throw new BadRequestException("Nom d'entreprise trop long");
      }
    }
    if (body.legalRepresentativeName !== undefined) {
      if (
        typeof body.legalRepresentativeName !== 'string' ||
        body.legalRepresentativeName.trim().length > 255
      ) {
        throw new BadRequestException('Représentant légal invalide');
      }
    }
    // contact_phone / contact_email are NOT NULL business contacts: an
    // explicit empty value is rejected rather than written as null.
    for (const key of ['contactPhone', 'contactEmail'] as const) {
      if (body[key] !== undefined) {
        if (typeof body[key] !== 'string' || !body[key].trim()) {
          throw new BadRequestException(`${key}: valeur requise`);
        }
      }
    }
    for (const key of ['tradeName', 'address', 'website'] as const) {
      if (body[key] !== undefined && typeof body[key] !== 'string') {
        throw new BadRequestException(`${key}: texte attendu`);
      }
    }

    let profile = await this.supabase.findProviderProfileByUserId(userId);
    if (!profile) {
      const [providerType, verification] = await Promise.all([
        this.supabase.findProviderTypeByCode('TRANSITAIRE'),
        this.supabase.findVerificationStatusByCode('PENDING'),
      ]);
      if (!providerType || !verification) {
        throw new InternalServerErrorException('Erreur de configuration interne');
      }
      // legal_name is NOT NULL in DB; map from body.company which is validated above
      const legalName = body.company?.trim();
      try {
        profile = await this.supabase.insertProviderProfile({
          user_id: userId,
          provider_type: 'TRANSITAIRE',
          provider_type_id: providerType.id,
          verification_status: verification.code,
          verification_status_id: verification.id,
          registration_submitted_at: new Date().toISOString(),
          legal_name: legalName,
          trade_name: body.tradeName?.trim() || legalName,
          company_name: body.companyName?.trim() ?? legalName ?? null,
          legal_representative_name:
            body.legalRepresentativeName?.trim() || null,
          contact_phone:
            body.contactPhone?.trim() || user.phone || null,
          contact_email:
            body.contactEmail?.trim() || user.email || null,
          address: body.address?.trim() || null,
          website: body.website?.trim() || null,
        });
      } catch (e: any) {
        // Concurrent submission raced this insert: fall back to the row the
        // other request created (user_id is unique on provider_profiles).
        const msg = String(e?.message ?? '');
        if (/duplicate key|23505|unique/i.test(msg)) {
          profile = await this.supabase.findProviderProfileByUserId(userId);
          if (!profile) throw e;
        } else {
          throw e;
        }
      }
    }

    const update: Record<string, any> = {};
    if (body.company !== undefined) {
      const company = body.company.trim();
      update.legal_name = company;
      update.trade_name = company;
    }
    if (body.tradeName !== undefined) {
      update.trade_name = body.tradeName.trim() || null;
    }
    if (body.companyName !== undefined) {
      update.company_name = body.companyName.trim() || null;
    }
    if (body.legalRepresentativeName !== undefined) {
      update.legal_representative_name =
        body.legalRepresentativeName.trim() || null;
    }
    if (body.contactPhone !== undefined) {
      update.contact_phone = body.contactPhone.trim();
    }
    if (body.contactEmail !== undefined) {
      update.contact_email = body.contactEmail.trim();
    }
    if (body.address !== undefined) {
      update.address = body.address.trim() || null;
    }
    if (body.website !== undefined) {
      update.website = body.website.trim() || null;
    }
    if (body.operations !== undefined) {
      // V1 has a single operation kind (customs clearance); kept for forward compat.
    }
    let zones: string[] | undefined;
    if (Array.isArray(body.zones)) {
      const codes = (await this.supabase.findAllLocations()).map((l: any) => l.code);
      const valid = new Set([...Object.keys(ZONE_TO_LOCATION_CODES), ...codes]);
      zones = body.zones.filter((z: any) => valid.has(z));
    }
    const services = Array.isArray(body.services)
      ? body.services.filter((s: any) => typeof s === 'string').slice(0, 50)
      : undefined;
    const operations = Array.isArray(body.operations)
      ? body.operations.filter((o: any) => o === 'import' || o === 'export')
      : undefined;
    if (
      zones !== undefined ||
      services !== undefined ||
      operations !== undefined
    ) {
      const existing = this.parseProviderMeta(profile.description);
      const meta = {
        services: services ?? existing.services ?? [],
        zones: zones ?? existing.zones ?? [],
        operations: operations ?? existing.operations ?? [],
      };
      update.description = JSON.stringify(meta);
    }
    update.registration_submitted_at =
      profile.registration_submitted_at ?? new Date().toISOString();

    await this.supabase.updateProviderProfile(userId, update);

    // Sync professional_locations for backend-side matching and ensure the
    // provider is flagged as offering customs clearance. The two are
    // independent, so they run in parallel; the service flag stays
    // best-effort while location-sync errors propagate.
    if (zones !== undefined) {
      await Promise.all([
        this.syncProfessionalLocations(profile.id, zones),
        this.ensureCustomsServiceFlag(profile.id).catch(() => {}),
      ]);
    }

    // Drop the cached profile so the response below (and the next
    // GET /users/me) reflects the mutation immediately.
    await this.appCache?.invalidateUserProfile(userId);
    return this.findOne(userId);
  }

  /** Best-effort: flag the provider as offering customs clearance. */
  private async ensureCustomsServiceFlag(
    providerProfileId: string,
  ): Promise<void> {
    const servicesRows = await this.supabase.findProviderServices(
      providerProfileId,
    );
    if ((servicesRows as any[]).length) return;
    const customs = await this.supabase
      .findServiceTypeByCode('customs')
      .catch(() => null);
    if (customs) {
      await this.supabase.insertProviderService({
        provider_profile_id: providerProfileId,
        service_type_id: customs.id,
      });
    }
  }

  /**
   * Reconcile professional_locations with the requested zones. The desired
   * end state is computed up front and applied atomically through the
   * sync_provider_professional_locations RPC (migration 016), which also
   * serializes concurrent syncs per profile. Exactly one row — the first
   * matched location — is primary.
   *
   * If the RPC is not yet deployed (PGRST202 / function missing), falls back
   * to the equivalent sequential path so the endpoint keeps working.
   */
  private async syncProfessionalLocations(
    providerProfileId: string,
    zones: string[],
  ): Promise<void> {
    const allLocations = await this.supabase.findAllLocations();
    const wantedCodes = new Set(
      zones.flatMap((z) => ZONE_TO_LOCATION_CODES[z] ?? [z]),
    );
    const matched = (allLocations as any[]).filter((l) =>
      wantedCodes.has(l.code),
    );
    const locationIds = [
      ...new Set(matched.map((m: any) => m.id as number)),
    ];

    try {
      await this.supabase.rpc('sync_provider_professional_locations', {
        p_provider_profile_id: providerProfileId,
        p_location_ids: locationIds,
      });
      // The RPC rewrote professional_locations; drop any memoized reads of
      // that table while keeping unrelated cached reads (locations catalog,
      // profiles) valid for the rest of the request.
      memoDeletePrefix('proLocations:');
    } catch (e) {
      if (!isMissingFunctionError(e)) throw e;
      await this.syncProfessionalLocationsSequential(
        providerProfileId,
        matched,
      );
    }
  }

  /**
   * Sequential fallback for syncProfessionalLocations when the RPC is not
   * deployed yet. Mirrors the RPC semantics: delete removed rows, insert new
   * rows as non-primary, then demote-all/promote-first so exactly one primary
   * exists. Not atomic — residual races surface as the DB unique violation,
   * which propagates to the client instead of being swallowed.
   */
  private async syncProfessionalLocationsSequential(
    providerProfileId: string,
    matched: any[],
  ): Promise<void> {
    const current = (await this.supabase.findProfessionalLocations(
      providerProfileId,
    )) as any[];
    const matchedIds = new Set(matched.map((m) => m.id));

    for (const row of current) {
      if (!matchedIds.has(row.location_id)) {
        await this.supabase.deleteProfessionalLocation(row.id);
      }
    }

    const surviving = current.filter((r) => matchedIds.has(r.location_id));
    const survivingIds = new Set(surviving.map((r) => r.location_id));
    const toInsert = matched.filter((m) => !survivingIds.has(m.id));

    const inserted = toInsert.length
      ? ((await this.supabase.insertProfessionalLocations(
          toInsert.map((loc: any) => ({
            provider_profile_id: providerProfileId,
            location_id: loc.id,
            is_primary: false,
          })),
        )) as any[])
      : [];

    const finalRows = [...surviving, ...(inserted ?? [])];
    const primaryLocationId = matched[0]?.id;
    if (primaryLocationId == null) return;

    for (const row of finalRows) {
      const shouldBePrimary = row.location_id === primaryLocationId;
      if (Boolean(row.is_primary) !== shouldBePrimary) {
        await this.supabase.update(
          'professional_locations',
          { id: row.id },
          { is_primary: shouldBePrimary },
        );
      }
    }
  }

  /**
   * Batched variant of attachProfiles for list endpoints. Issues a fixed
   * number of `IN (...)` queries regardless of user count (~8 total for 200
   * users) instead of ~6 queries per TRANSITAIRE user, then groups rows in
   * memory. Produces the exact same response shape as attachProfiles.
   */
  /**
   * Admin directory (GET /users). The payload is identical for every admin
   * role and only changes through DB writes, so it is cached in Redis for
   * APP_CACHE_TTL.adminUsersList seconds; SupabaseService invalidates the
   * key on any write to a contributing table. Authorization is unchanged —
   * the endpoint guards still run before this method.
   */
  async findAll() {
    if (this.appCache?.isAvailable()) {
      return this.appCache.getOrSet(
        this.appCache.adminUsersListKey(),
        APP_CACHE_TTL.adminUsersList,
        () => this.findAllUncached(),
      );
    }
    return this.findAllUncached();
  }

  private async findAllUncached() {
    const result = await this.supabase.findAuthUsers({ pageSize: 200 });
    const users = result.data ?? [];
    if (!users.length) return [];

    const userIds = users.map((u: any) => u.id);

    const [clientProfilesRes, providerProfilesRes, allLocations] =
      await Promise.all([
        this.supabase.findMany<any>('client_profiles', {
          filter: { user_id: { in: userIds } },
          pageSize: 500,
        }),
        this.supabase.findMany<any>('provider_profiles', {
          filter: { user_id: { in: userIds } },
          pageSize: 500,
        }),
        this.supabase.findAllLocations().catch(() => [] as any[]),
      ]);
    const clientProfiles = clientProfilesRes.data ?? [];
    const providerProfiles = providerProfilesRes.data ?? [];

    const providerIds = providerProfiles.map((p: any) => p.id);
    const [proLocationRows, providerServiceRows, providerDocumentRows] =
      providerIds.length
        ? await Promise.all([
            this.supabase
              .findMany<any>('professional_locations', {
                filter: { provider_profile_id: { in: providerIds } },
                pageSize: 2000,
              })
              .then((r) => r.data ?? [])
              .catch(() => [] as any[]),
            this.supabase
              .findMany<any>('provider_services', {
                filter: { provider_profile_id: { in: providerIds } },
                pageSize: 2000,
              })
              .then((r) => r.data ?? [])
              .catch(() => [] as any[]),
            this.supabase
              .findMany<any>('provider_documents', {
                filter: { provider_profile_id: { in: providerIds } },
                pageSize: 2000,
              })
              .then((r) => r.data ?? [])
              .catch(() => [] as any[]),
          ])
        : [[], [], []];

    // locationNames and providerDocTypes both depend only on the round-2
    // rows above — run them concurrently instead of two sequential round
    // trips.
    const referencedLocationIds = [
      ...new Set(
        (proLocationRows as any[])
          .map((r) => r.location_id)
          .filter((v) => v != null)
          .map(Number),
      ),
    ];
    const [locationNames, providerDocTypes] = await Promise.all([
      referencedLocationIds.length
        ? this.supabase
            .findLocationNamesByIds(referencedLocationIds)
            .catch(() => new Map<number, string>())
        : Promise.resolve(new Map<number, string>()),
      // Single batched document_types lookup for every embedded document.
      loadDocumentTypes(
        this.supabase,
        collectDocumentTypeIds(providerDocumentRows as any[]),
      ).catch(() => new Map()),
    ]);

    const groupByProvider = (rows: any[]) => {
      const map = new Map<string, any[]>();
      for (const row of rows) {
        const arr = map.get(row.provider_profile_id) ?? [];
        arr.push(row);
        map.set(row.provider_profile_id, arr);
      }
      return map;
    };
    const locationsByProvider = groupByProvider(proLocationRows as any[]);
    const servicesByProvider = groupByProvider(providerServiceRows as any[]);
    const documentsByProvider = groupByProvider(
      providerDocumentRows as any[],
    );

    // Preserve findProfessionalLocationsByProvider ordering per provider.
    for (const rows of locationsByProvider.values()) {
      rows.sort((a: any, b: any) => {
        const primary = Number(b.is_primary ?? false) - Number(a.is_primary ?? false);
        if (primary !== 0) return primary;
        return String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''));
      });
      for (const row of rows) {
        row.location_name = locationNames.get(row.location_id) ?? null;
      }
    }

    const clientByUser = new Map(
      clientProfiles.map((p: any) => [p.user_id, p]),
    );
    const providerByUser = new Map(
      providerProfiles.map((p: any) => [p.user_id, p]),
    );

    return users.map((u: any) => {
      const clientProfile = clientByUser.get(u.id) ?? null;
      const providerProfile = providerByUser.get(u.id) ?? null;
      let enrichedProvider: any = providerProfile;
      if (providerProfile?.id) {
        enrichedProvider = this.buildEnrichedProvider(
          providerProfile,
          locationsByProvider.get(providerProfile.id) ?? [],
          servicesByProvider.get(providerProfile.id) ?? [],
          toDocumentList(
            documentsByProvider.get(providerProfile.id) ?? [],
            providerDocTypes,
          ),
          allLocations as any[],
        );
      }
      const profile =
        u.role === USER_ROLES.CLIENT ? clientProfile : providerProfile;
      const name = resolveUserName(u, profile);
      return {
        ...sanitizeUser(u),
        firstName: name.firstName,
        lastName: name.lastName,
        fullName: name.fullName,
        avatarUrl: u.avatar_url ?? null,
        clientProfile,
        providerProfile: enrichedProvider,
      };
    });
  }

  /**
   * GET /users/me and GET /users/:id (own profile) read path. The sanitized
   * response is cached per user for APP_CACHE_TTL.userProfile seconds —
   * authorization is still enforced by callers (findOneScoped checks
   * ownership BEFORE this runs, and the key is scoped to the target user
   * id, so one user can never read another's cached profile). Mutations
   * invalidate the key before re-reading, so the returned payload is always
   * fresh.
   */
  async findOne(id: string) {
    if (this.appCache?.isAvailable()) {
      return this.appCache.getOrSet(
        this.appCache.userProfileKey(id),
        APP_CACHE_TTL.userProfile,
        () => this.findOneUncached(id),
      );
    }
    return this.findOneUncached(id);
  }

  private async findOneUncached(id: string) {
    const user = await this.supabase.findAuthUserById(id);
    if (!user || user.deleted_at) return null;

    const [permissions, withProfiles] = await Promise.all([
      this.supabase
        .findPermissionsByRole(user.role)
        .catch(() => [] as string[]),
      this.attachProfiles(user),
    ]);

    const name = resolveUserName(
      user,
      user.role === USER_ROLES.CLIENT
        ? withProfiles.clientProfile
        : withProfiles.providerProfile,
    );

    return {
      ...withProfiles,
      firstName: name.firstName,
      lastName: name.lastName,
      fullName: name.fullName,
      avatarUrl: user.avatar_url ?? null,
      // Pending email-change state — the only pending-verification
      // information the client needs to render the verification screen.
      pendingEmail: user.pending_email ?? null,
      pendingEmailRequestedAt: user.pending_email_requested_at ?? null,
      roles: [user.role],
      permissions,
    };
  }

  async updateMe(userId: string, body: any) {
    const user = await this.supabase.findAuthUserById(userId);
    if (!user || user.deleted_at)
      throw new NotFoundException('Utilisateur introuvable');

    const userUpdate: Record<string, any> = {};
    if (body.preferredLanguage !== undefined) {
      if (!SUPPORTED_LOCALES.includes(body.preferredLanguage)) {
        throw new BadRequestException('Langue non supportée');
      }
      userUpdate.locale = body.preferredLanguage;
    }
    if (body.dateOfBirth !== undefined) {
      const dob = new Date(body.dateOfBirth);
      if (Number.isNaN(dob.getTime())) {
        throw new BadRequestException('Date de naissance invalide');
      }
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (dob > today) {
        throw new BadRequestException(
          'La date de naissance ne peut pas être dans le futur',
        );
      }
      userUpdate.date_of_birth = dob.toISOString().slice(0, 10);
    }
    if (body.email !== undefined || body.phone !== undefined) {
      throw new BadRequestException(
        "La modification de l'email ou du téléphone nécessite un workflow de vérification",
      );
    }

    // Client-profile fields (names, company, client type) live in
    // client_profiles and must stay in sync with users.first_name /
    // users.last_name (the display name).
    const hasNameUpdate =
      body.firstName !== undefined ||
      body.lastName !== undefined ||
      body.fullName !== undefined;
    const hasClientProfileUpdate =
      hasNameUpdate ||
      body.companyName !== undefined ||
      body.clientType !== undefined;
    let clientProfileWritten = false;
    if (hasClientProfileUpdate) {
      if (user.role !== USER_ROLES.CLIENT) {
        // provider_profiles has no contact-person name columns; legal/trade
        // names are managed through the verification workflow instead.
        throw new BadRequestException(
          'Ces champs de profil sont réservés aux comptes clients',
        );
      }

      const profile = await this.supabase.findClientProfileByUserId(userId);
      const profileUpdate: Record<string, any> = {};

      if (hasNameUpdate) {
        const current = resolveUserName(user, profile);

        // Omitted fields keep their current value; an explicitly supplied
        // empty string clears that part of the name. `fullName` is accepted
        // as a convenience and is split unless firstName/lastName are given.
        let firstName = current.firstName;
        let lastName = current.lastName;
        if (body.fullName !== undefined) {
          const parts = splitFullName(body.fullName);
          firstName = parts.firstName;
          lastName = parts.lastName;
        }
        if (body.firstName !== undefined) {
          firstName = String(body.firstName ?? '').trim();
        }
        if (body.lastName !== undefined) {
          lastName = String(body.lastName ?? '').trim();
        }

        const fullName = [firstName, lastName].filter(Boolean).join(' ');
        userUpdate.first_name = firstName || null;
        userUpdate.last_name = lastName || null;
        profileUpdate.full_name = fullName || null;
      }

      if (body.companyName !== undefined) {
        profileUpdate.company_name =
          String(body.companyName ?? '').trim() || null;
      }
      if (body.clientType !== undefined) {
        const code = String(body.clientType ?? '').trim();
        if (!code) {
          profileUpdate.client_type_id = null;
        } else {
          const clientType =
            await this.supabase.findClientTypeByCode(code);
          if (!clientType) {
            throw new BadRequestException('Type de client inconnu');
          }
          profileUpdate.client_type_id = clientType.id;
        }
      }

      if (Object.keys(profileUpdate).length) {
        if (profile) {
          await this.supabase.updateClientProfile(userId, profileUpdate);
        } else {
          // Older accounts may have no client_profiles row; create it so the
          // profile is resolvable. Other columns stay nullable/default.
          try {
            await this.supabase.insertClientProfile({
              user_id: userId,
              ...profileUpdate,
            });
          } catch (e) {
            this.logger.warn(
              `client_profiles insert failed for ${userId}: ${(e as Error).message}`,
            );
          }
        }
        clientProfileWritten = true;
      }
    }

    if (Object.keys(userUpdate).length === 0 && !clientProfileWritten) {
      throw new BadRequestException('Aucun champ à mettre à jour');
    }
    if (Object.keys(userUpdate).length) {
      await this.supabase.updateAuthUserRecord(userId, userUpdate);
    }

    // Audit: record WHICH editable fields changed (never values that could
    // contain secrets — names/locale/DOB are non-sensitive profile data).
    const changedFields = [
      ...Object.keys(userUpdate),
      ...(clientProfileWritten ? ['client_profile'] : []),
    ];
    try {
      await this.supabase.createAuditLog({
        actorId: userId,
        action: 'PROFILE_UPDATED',
        entity: 'User',
        entityId: userId,
        afterData: { fields: changedFields },
      });
    } catch {
      // Audit failure must not break the profile update.
    }
    await this.appCache?.invalidateUserProfile(userId);
    return this.findOne(userId);
  }

  /**
   * IDOR-safe variant of findOne for GET /users/:id. A user may only read
   * their own profile; SUPER_ADMIN and RESPONSABLE_OPERATIONS may read any
   * profile (mirroring GET /users which uses the same admin roles).
   */
  async findOneScoped(id: string, requester: any) {
    const requesterRoles: string[] =
      requester?.roles ?? (requester?.role ? [requester.role] : []);
    const isSelf = id === requester?.id;
    const adminRoles: string[] = [
      USER_ROLES.SUPER_ADMIN,
      USER_ROLES.RESPONSABLE_OPERATIONS,
    ];
    const isAdmin = requesterRoles.some((r) => adminRoles.includes(r));
    if (!isSelf && !isAdmin) {
      throw new ForbiddenException('Accès refusé');
    }
    const result = await this.findOne(id);
    if (!result) {
      throw new NotFoundException('Utilisateur introuvable');
    }
    return result;
  }

  async updateStatus(id: string, status: string) {
    const user = await this.supabase.findAuthUserById(id);
    if (!user || user.deleted_at)
      throw new NotFoundException('Utilisateur introuvable');
    try {
      const updated = await this.supabase.setAuthUserStatus(id, status);
      await this.appCache?.invalidateUserProfile(id);
      await this.appCache?.invalidateAdminDashboards();
      return this.attachProfiles({ ...user, ...updated });
    } catch {
      throw new BadRequestException(`Statut "${status}" inconnu`);
    }
  }

  async validateProviderAccess(userId: string) {
    const user = await this.supabase.findAuthUserById(userId);
    if (!user || user.deleted_at)
      throw new NotFoundException('Utilisateur introuvable');
    if (user.role !== USER_ROLES.TRANSITAIRE) {
      throw new ForbiddenException('Accès réservé aux prestataires');
    }
    if (user.status !== 'ACTIVE') {
      throw new ForbiddenException('Compte prestataire non activé');
    }
    const professionalProfile =
      await this.supabase.findProviderProfileByUserId(userId);
    if (
      !professionalProfile ||
      professionalProfile.verification_status !== 'APPROVED' ||
      professionalProfile.verification_status_consistent === false
    ) {
      throw new ForbiddenException('Compte prestataire non approuvé');
    }
    return user;
  }

  /**
   * Authenticated CLIENT → provider upgrade (POST /users/me/upgrade-to-provider).
   *
   * Preserves the account identity completely: same user.id, email, phone,
   * password, sessions and all FK-linked data (transits, offers, payments,
   * documents). Only users.role changes CLIENT → provider type, which ends
   * CLIENT-side capabilities (the TRANSITAIRE permission set has no
   * transits:create / offers:select) — the client_profiles row is kept so no
   * client data is lost.
   *
   * Safety properties:
   *  - Requires an authenticated, ACTIVE, email-verified session (guards).
   *  - Never accepts email/phone/password — contact fields are sourced from
   *    the users row, not the request.
   *  - provider_profiles.user_id is UNIQUE; an existing profile is reused so
   *    a retry after a mid-flight failure resumes instead of duplicating.
   *  - The role switch happens AFTER the profile exists; if it fails, the
   *    retry completes the switch (idempotent).
   *  - verification_status stays PENDING — admin approval and document
   *    requirements are unchanged; nothing is auto-approved.
   */
  async upgradeToProvider(userId: string, dto: UpgradeToProviderDto) {
    const user = await this.supabase.findAuthUserById(userId);
    if (!user || user.deleted_at)
      throw new NotFoundException('Utilisateur introuvable');
    const locked =
      user.locked_until &&
      new Date(user.locked_until).getTime() > Date.now();
    if (user.status !== 'ACTIVE' || locked) {
      throw new ForbiddenException('Compte inactif');
    }
    if (user.role !== USER_ROLES.CLIENT) {
      throw new ConflictException({
        success: false,
        code: 'ACCOUNT_EXISTS',
        message: 'Ce compte est déjà un compte professionnel',
      });
    }
    const providerTypeCode = dto.providerType.trim().toUpperCase();
    const [providerType, verification, existingProfile] = await Promise.all([
      this.supabase.findProviderTypeByCode(providerTypeCode),
      this.supabase.findVerificationStatusByCode('PENDING'),
      this.supabase.findProviderProfileByUserId(userId),
    ]);
    if (!providerType) {
      throw new BadRequestException('Type de prestataire inconnu');
    }
    if (!verification) {
      throw new InternalServerErrorException('Erreur de configuration interne');
    }
    if (
      existingProfile &&
      String(existingProfile.provider_type).toUpperCase() !== providerTypeCode
    ) {
      throw new ConflictException({
        success: false,
        code: 'PROVIDER_PROFILE_EXISTS',
        message: 'Un profil professionnel existe déjà pour ce compte',
      });
    }

    const companyName = dto.companyName.trim();
    let profile = existingProfile;
    if (!profile) {
      try {
        profile = await this.supabase.insertProviderProfile({
          user_id: userId,
          provider_type: providerType.code ?? providerTypeCode,
          provider_type_id: providerType.id,
          legal_name: companyName,
          trade_name: dto.tradeName?.trim() || companyName,
          company_name: companyName,
          legal_representative_name:
            dto.legalRepresentativeName?.trim() || null,
          tax_identification_number:
            dto.taxIdentificationNumber?.trim() || null,
          website: dto.website?.trim() || null,
          address: dto.address?.trim() || null,
          // Source of truth = the verified users row, never client input.
          contact_phone: user.phone,
          contact_email: user.email,
          verification_status: verification.code,
          verification_status_id: verification.id,
          registration_submitted_at: new Date().toISOString(),
        });
      } catch (e: any) {
        const msg = String(e?.message ?? '');
        if (/duplicate key|23505|unique/i.test(msg)) {
          // Concurrent upgrade raced the insert — reuse the winner's row.
          profile = await this.supabase.findProviderProfileByUserId(userId);
          if (!profile) throw e;
        } else {
          throw e;
        }
      }
    }

    // Role switch LAST: the provider profile must exist first so a failure
    // here leaves a recoverable state the retry can complete.
    const newRole = providerType.code ?? providerTypeCode;
    if (user.role !== newRole) {
      await this.supabase.updateAuthUserRecord(userId, { role: newRole });
    }

    if (profile?.id && dto.zones?.length) {
      try {
        await this.syncProfessionalLocations(profile.id, dto.zones);
      } catch (e) {
        this.logger.warn(
          `professional_locations sync failed for provider ${profile.id}: ${(e as Error).message}`,
        );
      }
    }

    await this.appCache?.invalidateUserProfile(userId);
    try {
      await this.supabase.insertAuditLogEntry({
        userId,
        action: 'UPGRADE_CLIENT_TO_PROVIDER',
        entityType: 'users',
        entityId: userId,
        newValues: { providerType: providerTypeCode },
      });
    } catch {
      // Audit failures must not break the upgrade.
    }

    const updated = { ...user, role: newRole };
    return {
      success: true,
      user: await this.attachProfiles(updated),
      providerProfile: profile,
      requiresProviderVerification: true,
      previousRole: USER_ROLES.CLIENT,
      newRole,
    };
  }
}
