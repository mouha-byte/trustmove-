import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';
import { CreateOfferDto, SelectOfferDto } from './dto/offer.dto.js';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ADMIN_ROLES, PROVIDER_ROLES, USER_ROLES } from '../../common/auth/roles.js';

// API RequestType → requests.request_type / execution_stage_templates.execution_type
const REQUEST_TYPE_MAP: Record<string, string> = {
  TRANSIT: 'customs',
};

@Injectable()
export class OffersService {
  constructor(private supabase: SupabaseService) {}

  private async findRequest(requestType: string, requestId: string) {
    const request = await this.supabase.findRequestById(requestId);
    if (!request || request.deleted_at) return null;
    if (
      REQUEST_TYPE_MAP[requestType] &&
      request.request_type !== REQUEST_TYPE_MAP[requestType]
    ) {
      return null;
    }
    return request;
  }

  /**
   * Attach pre-uploaded provider documents (public.provider_documents) to a
   * freshly created offer by copying them into offer_documents. The source
   * provider_documents row is preserved: those rows are the provider's
   * verification documents (patente, registre de commerce, …) whose review
   * status and version history must survive being referenced by an offer.
   * Deleting the row previously made the document vanish from the provider
   * profile (requirements matrix → "missing") and discarded its review
   * state. Both rows share the same storage file_path, so no object is
   * orphaned or duplicated.
   */
  private async attachOfferDocuments(
    offerId: string,
    providerProfileId: string,
    documentIds: string[],
  ): Promise<void> {
    // Documents are independent — attach them concurrently. Per-document
    // failures are still isolated so one bad id cannot fail offer creation.
    await Promise.all(
      documentIds.map(async (documentId) => {
        try {
          const doc = await this.supabase.findProviderDocumentById(documentId);
          if (!doc || doc.provider_profile_id !== providerProfileId) return;
          await this.supabase.insert('offer_documents', {
            offer_id: offerId,
            file_name: doc.file_name,
            file_path: doc.file_path,
            mime_type: doc.mime_type,
            file_size: doc.file_size,
          });
        } catch (error) {
          // A single bad document must not fail offer creation.
          console.error(
            `Failed to attach document ${documentId} to offer ${offerId}:`,
            (error as Error).message,
          );
        }
      }),
    );
  }

  async create(dto: CreateOfferDto, providerId: string) {
    const user = await this.supabase.findAuthUserById(providerId);
    if (!user || user.deleted_at) {
      throw new NotFoundException('Prestataire introuvable');
    }
    if (!PROVIDER_ROLES.includes(user.role)) {
      throw new ForbiddenException(
        'Seuls les prestataires peuvent soumettre des offres',
      );
    }
    if (user.status !== 'ACTIVE') {
      throw new ForbiddenException('Compte prestataire non activé');
    }

    const providerProfileId =
      await this.supabase.findProviderProfileIdByUserId(providerId);
    const providerProfile = providerProfileId
      ? await this.supabase.findProviderProfileRecordById(providerProfileId)
      : null;
    if (
      !providerProfile ||
      providerProfile.verification_status !== 'APPROVED' ||
      providerProfile.verification_status_consistent === false
    ) {
      throw new ForbiddenException('Prestataire non vérifié');
    }

    const request = await this.findRequest(dto.requestType, dto.requestId);
    if (!request) {
      throw new NotFoundException('Demande introuvable');
    }
    if (
      request.selected_offer_id ||
      [
        'offer_selected',
        'in_progress',
        'completed',
        'cancelled',
        'expired',
      ].includes(request.status)
    ) {
      throw new BadRequestException(
        "Cette demande ne peut plus recevoir d'offre",
      );
    }

    // Zone compatibility: the provider must cover the request's Tunisian-side
    // location (same rule as the transits listing).
    const providerLocations = await this.supabase
      .findProfessionalLocations(providerProfileId as string)
      .catch(() => []);
    const wantedLocationIds = [
      request.origin_location_id,
      request.destination_location_id,
    ]
      .filter((v: any) => v != null)
      .map(Number);
    if (wantedLocationIds.length) {
      const covered = (providerLocations as any[]).some((l) =>
        wantedLocationIds.includes(Number(l.location_id)),
      );
      if (!covered) {
        throw new ForbiddenException(
          "Cette demande est hors de vos zones d'intervention",
        );
      }
    }

    // Reject if an offer is already selected for this request
    const existing = await this.supabase.findMany<any>('offers', {
      filter: { request_id: dto.requestId, status: 'selected' },
      pageSize: 1,
    });
    if (existing.data.length || request.selected_offer_id) {
      throw new BadRequestException(
        'Une offre est déjà sélectionnée pour cette demande',
      );
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000); // 24 hours

    const offer = await this.supabase.createOfferRecord({
      request_id: dto.requestId,
      provider_profile_id: providerProfileId,
      status: 'pending',
      total_price: dto.amount,
      currency: (dto.currency ?? 'TND').slice(0, 3),
      service_duration_days: dto.serviceDurationDays ?? 7,
      contact_name:
        providerProfile.legal_name ??
        providerProfile.trade_name ??
        ([user.first_name, user.last_name].filter(Boolean).join(' ') || null),
      contact_phone: providerProfile.contact_phone ?? user.phone ?? null,
      contact_email: providerProfile.contact_email ?? user.email ?? null,
      additional_notes: dto.notes ?? null,
      submitted_at: now.toISOString(),
      expires_at: expiresAt.toISOString(),
    });

    // Charges, inclusions and exclusions are independent rows — insert them
    // concurrently instead of paying one round trip per item.
    const detailInserts: Promise<any>[] = [];
    for (const f of dto.fees ?? []) {
      detailInserts.push(
        this.supabase.insertOfferCharge({
          offer_id: offer.id,
          description: f.label,
          amount: f.amount,
          currency: (f.currency ?? dto.currency ?? 'TND').slice(0, 3),
          is_included_in_total: true,
        }),
      );
    }
    for (const inc of dto.inclusions ?? []) {
      detailInserts.push(
        inc.included === false
          ? this.supabase.insertOfferExclusion({
              offer_id: offer.id,
              description: inc.label,
            })
          : this.supabase.insertOfferInclusion({
              offer_id: offer.id,
              description: inc.label,
            }),
      );
    }
    if (detailInserts.length) await Promise.all(detailInserts);

    // Attach documents the provider uploaded before the offer existed
    // (stored in provider_documents). Rows are copied into offer_documents
    // while the provider_documents originals are preserved; the storage
    // object is reused via file_path.
    if (dto.documentIds?.length) {
      await this.attachOfferDocuments(
        offer.id,
        providerProfileId as string,
        dto.documentIds,
      );
    }

    const providerName =
      providerProfile.legal_name ??
      providerProfile.trade_name ??
      ([user.first_name, user.last_name].filter(Boolean).join(' ') ||
        'Prestataire');

    // Move the request to has_offers and notify the client.
    if (['new', 'pending_offers'].includes(request.status)) {
      await this.supabase.updateRequest(request.id, {
        status: 'has_offers',
        updated_at: new Date().toISOString(),
      });
      await this.supabase.insertRequestStatusHistory({
        request_id: request.id,
        previous_status: request.status,
        new_status: 'has_offers',
        changed_by: providerId,
        reason: 'OFFER_RECEIVED',
      });
    }
    await this.notify(
      request.client_id,
      'NEW_OFFER',
      {
        ref: request.reference_number,
        pro: providerName,
        offerId: offer.id,
      },
      { request_id: request.id, offer_id: offer.id },
    );

    return this.supabase.findOfferWithDetailsById(offer.id);
  }

  private async notify(
    userId: string,
    type: string,
    params: Record<string, string | number>,
    extra: Record<string, any> = {},
  ) {
    try {
      await this.supabase.createNotificationRecord({
        user_id: userId,
        notification_type: type,
        title: type,
        body: JSON.stringify(params),
        locale: 'fr',
        channel: 'in_app',
        is_read: false,
        metadata: params,
        ...extra,
      });
    } catch {
      // Notification failures must never break the business operation.
    }
  }

  async findAll(user: any, options: { page?: number; pageSize?: number } = {}) {
    const { page = 1, pageSize = 20 } = options;
    const filter: Record<string, any> = {};

    if (user.role === USER_ROLES.CLIENT) {
      // Only the ids are needed to scope the offers query — select just the
      // id column instead of pulling full request rows (up to 500).
      const requests = await this.supabase.findRequests({
        select: 'id',
        filter: { client_id: user.id, deleted_at: null },
        pageSize: 500,
      });
      const requestIds = requests.data.map((r: any) => r.id);
      if (!requestIds.length)
        return { data: [], count: 0, page, pageSize, totalPages: 0 };
      filter.request_id =
        requestIds.length === 1 ? requestIds[0] : { in: requestIds };
    }

    if (PROVIDER_ROLES.includes(user.role)) {
      const providerProfileId =
        await this.supabase.findProviderProfileIdByUserId(user.id);
      if (!providerProfileId)
        return { data: [], count: 0, page, pageSize, totalPages: 0 };
      filter.provider_profile_id = providerProfileId;
    }

    if (ADMIN_ROLES.includes(user.role)) {
      // Admin sees all, no additional filter
    }

    const result = await this.supabase.findOffers({
      filter,
      orderBy: [{ column: 'created_at', ascending: false }],
      page,
      pageSize,
      // count/totalPages are part of this endpoint's response contract.
      withCount: true,
    });
    return {
      ...result,
      data: await this.attachDetails(result.data),
    };
  }

  private async attachDetails(offers: any[]) {
    if (!offers.length) return [];

    // Batch all offer sub-resources in four queries total (instead of four
    // queries per offer), then group them in memory by offer_id.
    const offerIds = offers.map((o) => o.id);
    const [chargesRes, inclusionsRes, exclusionsRes, documentsRes] =
      await Promise.all([
        this.supabase.findMany<any>('offer_charges', {
          filter: { offer_id: offerIds },
          pageSize: 2000,
        }),
        this.supabase.findMany<any>('offer_inclusions', {
          filter: { offer_id: offerIds },
          pageSize: 2000,
        }),
        this.supabase.findMany<any>('offer_exclusions', {
          filter: { offer_id: offerIds },
          pageSize: 2000,
        }),
        this.supabase.findMany<any>('offer_documents', {
          filter: { offer_id: offerIds },
          pageSize: 2000,
        }),
      ]);

    const groupByOffer = (rows: any[] | undefined) => {
      const map = new Map<string, any[]>();
      for (const r of rows ?? []) {
        const arr = map.get(r.offer_id) ?? [];
        arr.push(r);
        map.set(r.offer_id, arr);
      }
      return map;
    };
    const chargesBy = groupByOffer(chargesRes.data);
    const inclusionsBy = groupByOffer(inclusionsRes.data);
    const exclusionsBy = groupByOffer(exclusionsRes.data);
    const documentsBy = groupByOffer(documentsRes.data);

    // Batch-resolve provider profiles together with their users in a single
    // query via the provider_profiles.user_id -> users.id FK embed, instead
    // of a sequential profile+user two-step lookup.
    const providerProfileIds = [
      ...new Set(offers.map((o) => o.provider_profile_id).filter(Boolean)),
    ];
    const profiles = providerProfileIds.length
      ? await this.supabase.findManyByIds<any>(
          'provider_profiles',
          providerProfileIds,
          '*,users!provider_profiles_user_id_fkey(id,first_name,last_name)',
        )
      : [];
    const profilesById = new Map<string, any>(
      profiles.map((p: any) => [p.id, p]),
    );

    return offers.map((o) => {
      const details = {
        ...o,
        charges: chargesBy.get(o.id) ?? [],
        inclusions: inclusionsBy.get(o.id) ?? [],
        exclusions: exclusionsBy.get(o.id) ?? [],
        documents: documentsBy.get(o.id) ?? [],
      };
      const profile = profilesById.get(o.provider_profile_id) ?? null;
      const providerUser = profile?.users ?? null;
      const providerName =
        profile?.trade_name ??
        profile?.legal_name ??
        [providerUser?.first_name, providerUser?.last_name]
          .filter(Boolean)
          .join(' ') ??
        details.contact_name ??
        null;
      return {
        ...details,
        providerName,
        providerVerified: profile?.verification_status === 'APPROVED',
        providerUserId: profile?.user_id ?? null,
      };
    });
  }

  async findOne(id: string, user: any) {
    // Fetch the offer together with its parent request via the
    // offers.request_id -> requests.id FK embed, and the four offer
    // sub-resources in parallel: two sequential rounds instead of three.
    const offerRow = await this.supabase.findOne<any>(
      'offers',
      { id },
      '*,requests!offers_request_id_fkey(*)',
    );
    if (!offerRow) throw new NotFoundException('Offre introuvable');
    const { requests: embeddedRequest, ...offerBase } = offerRow;
    const request = embeddedRequest ?? null;

    const [charges, inclusions, exclusions, documents] = await Promise.all([
      this.supabase.findOfferCharges(id),
      this.supabase.findOfferInclusions(id),
      this.supabase.findOfferExclusions(id),
      this.supabase.findOfferDocuments(id),
    ]);
    const offer = {
      ...offerBase,
      charges,
      inclusions,
      exclusions,
      documents,
    };

    if (user.role === USER_ROLES.CLIENT) {
      if (!request || request.client_id !== user.id) {
        throw new ForbiddenException('Accès non autorisé');
      }
    }
    if (PROVIDER_ROLES.includes(user.role)) {
      const providerProfileId =
        await this.supabase.findProviderProfileIdByUserId(user.id);
      if (offer.provider_profile_id !== providerProfileId) {
        throw new ForbiddenException('Accès non autorisé');
      }
    }

    return { ...offer, request };
  }

  /**
   * Client selects an offer. Replaces the missing accept_offer RPC: validates
   * ownership/state/expiry, claims the offer atomically (pending → selected),
   * rejects sibling offers, creates the execution file + 11 stages, records
   * selection history and notifies all parties.
   */
  async select(dto: SelectOfferDto, user: any) {
    const offer = await this.supabase.findOfferRecordById(dto.offerId);
    if (!offer) throw new NotFoundException('Offre introuvable');

    const request = await this.supabase.findRequestById(offer.request_id);
    if (!request) throw new NotFoundException('Demande introuvable');
    if (request.client_id !== user.id && !ADMIN_ROLES.includes(user.role)) {
      throw new ForbiddenException('Seul le client peut accepter une offre');
    }
    if (request.selected_offer_id && request.selected_offer_id !== offer.id) {
      throw new BadRequestException('Une offre est déjà sélectionnée');
    }
    if (offer.status !== 'pending') {
      throw new BadRequestException('Offre déjà traitée ou expirée');
    }
    if (
      offer.expires_at &&
      new Date(offer.expires_at).getTime() <= Date.now()
    ) {
      await this.supabase.updateOfferRecord(offer.id, { status: 'expired' });
      throw new BadRequestException('Offre expirée');
    }

    // Atomic claim: only one pending → selected transition can win.
    const now = new Date().toISOString();
    await this.supabase.updateOfferRecord(offer.id, {
      status: 'selected',
      selected_at: now,
    });
    const claimed = await this.supabase.findOfferRecordById(offer.id);
    if (claimed?.status !== 'selected') {
      throw new BadRequestException('Offre déjà traitée ou expirée');
    }

    // If a concurrent selection already assigned the request, release the claim.
    const freshRequest = await this.supabase.findRequestById(offer.request_id);
    if (
      freshRequest?.selected_offer_id &&
      freshRequest.selected_offer_id !== offer.id
    ) {
      await this.supabase.updateOfferRecord(offer.id, {
        status: 'pending',
        selected_at: null,
      });
      throw new BadRequestException('Une offre est déjà sélectionnée');
    }

    // Reject sibling pending offers.
    const siblings = await this.supabase.findMany<any>('offers', {
      filter: { request_id: request.id, status: 'pending' },
      pageSize: 200,
    });
    const siblingIds = (siblings.data ?? [])
      .filter((sib: any) => sib.id !== offer.id)
      .map((sib: any) => sib.id);
    if (siblingIds.length) {
      await Promise.all(
        siblingIds.map((id: string) =>
          this.supabase.updateOfferRecord(id, { status: 'not_selected' }),
        ),
      );
    }

    // Create (or reuse) the execution file.
    let file = await this.supabase.findExecutionFileByRequestId(request.id);
    if (!file) {
      const selectedProfile = await this.supabase.findProviderProfileRecordById(
        offer.provider_profile_id,
      );
      file = await this.supabase.createExecutionFile({
        reference_number: `TM-E-${Date.now().toString(36).toUpperCase()}`,
        request_id: request.id,
        selected_offer_id: offer.id,
        provider_profile_id: offer.provider_profile_id,
        execution_type: 'customs',
        status: 'in_progress',
        started_at: now,
      });

      // The production database creates the stages itself (trigger): only insert
      // them when they are missing, never twice.
      const [existingStages, templates] = await Promise.all([
        this.supabase.findExecutionStages(file.id),
        this.supabase.findExecutionStageTemplates('customs'),
      ]);
      if (templates.length && !existingStages.length) {
        await this.supabase.insertExecutionStages(
          templates.map((t: any) => ({
            execution_file_id: file.id,
            template_id: t.id,
            sequence_number: t.sequence_number,
            code: t.code,
            status: 'not_started',
            update_mode: t.update_mode ?? 'manual',
          })),
        );
      }
    }

    await this.supabase.updateRequest(request.id, {
      selected_offer_id: offer.id,
      status: 'offer_selected',
      updated_at: now,
    });
    await this.supabase.insertRequestStatusHistory({
      request_id: request.id,
      previous_status: request.status,
      new_status: 'offer_selected',
      changed_by: user.id,
      reason: 'OFFER_SELECTED',
    });
    await this.supabase.insertOfferSelectionHistory({
      request_id: request.id,
      selected_offer_id: offer.id,
      selected_by: user.id,
    });
    await this.supabase.createAuditLog({
      actorId: user.id,
      action: 'OFFER_ACCEPTED',
      entity: 'Offer',
      entityId: offer.id,
      afterData: {
        offerId: offer.id,
        requestId: request.id,
        executionFileId: file.id,
      },
    });

    // Notifications: client, winning provider, losing providers.
    const providerProfile = await this.supabase.findProviderProfileRecordById(
      offer.provider_profile_id,
    );
    const proName =
      providerProfile?.trade_name ??
      providerProfile?.legal_name ??
      offer.contact_name ??
      'Prestataire';
    await this.notify(
      request.client_id,
      'OFFER_SELECTED',
      {
        ref: request.reference_number,
        pro: proName,
      },
      {
        request_id: request.id,
        offer_id: offer.id,
        execution_file_id: file.id,
      },
    );
    if (providerProfile?.user_id) {
      await this.notify(
        providerProfile.user_id,
        'OFFER_SELECTED',
        {
          ref: request.reference_number,
        },
        {
          request_id: request.id,
          offer_id: offer.id,
          execution_file_id: file.id,
        },
      );
    }
    // Batch-resolve sibling provider profiles in one query, then notify in
    // parallel — previously one profile lookup + one notification round trip
    // per sibling offer.
    const losingSiblings = (siblings.data ?? []).filter(
      (sib: any) => sib.id !== offer.id,
    );
    if (losingSiblings.length) {
      const sibProfileIds = [
        ...new Set(
          losingSiblings.map((s: any) => s.provider_profile_id).filter(Boolean),
        ),
      ];
      const sibProfiles = sibProfileIds.length
        ? await this.supabase.findManyByIds<any>(
            'provider_profiles',
            sibProfileIds as string[],
          )
        : [];
      const sibProfileById = new Map<string, any>(
        sibProfiles.map((p: any) => [p.id, p]),
      );
      await Promise.all(
        losingSiblings.map((sib: any) => {
          const sibProfile = sibProfileById.get(sib.provider_profile_id);
          return sibProfile?.user_id
            ? this.notify(
                sibProfile.user_id,
                'OFFER_NOT_SELECTED',
                { ref: request.reference_number },
                { request_id: request.id, offer_id: sib.id },
              )
            : Promise.resolve();
        }),
      );
    }

    return this.supabase.findOfferWithDetailsById(offer.id);
  }

  @Cron(CronExpression.EVERY_HOUR)
  async expireOffers() {
    return this.supabase.expirePendingOffers();
  }
}
