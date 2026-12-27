import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { SupabaseService } from '../../database/supabase.service.js';
import { CreateTransitDto, UpdateTransitStepDto } from './dto/transit.dto.js';
import { resolveCountryCode } from '../../common/utils/country-code.js';
import { ADMIN_ROLES, PROVIDER_ROLES, USER_ROLES } from '../../common/auth/roles.js';

// Legacy 11-step transit workflow, preserved in request metadata until the
// execution-stage engine takes over after offer selection.
const STEP_ORDER = [
  'CREATED',
  'DOCUMENTS_SUBMITTED',
  'DOCUMENTS_VERIFIED',
  'VISIT_SCHEDULED',
  'VISIT_COMPLETED',
  'ADMISSIBLE_CONFORME',
  'DUTIES_CALCULATED',
  'PAYMENT_PENDING',
  'PAYMENT_COMPLETED',
  'RELEASED',
  'CLOSED',
];

@Injectable()
export class TransitsService {
  constructor(
    private supabase: SupabaseService,
    @Optional() private readonly eventEmitter?: EventEmitter2,
  ) {}

  async create(dto: CreateTransitDto, clientId: string) {
    const reference = `TM-C-${Date.now().toString(36).toUpperCase()}`;

    const originCountry = resolveCountryCode(dto.origin);
    const destinationCountry = resolveCountryCode(dto.destination);
    if (!originCountry || !destinationCountry) {
      throw new BadRequestException(
        `Pays non reconnu: origine="${dto.origin}", destination="${dto.destination}". Utilisez un nom de pays ou un code ISO-2.`,
      );
    }

    const request = await this.supabase.createRequest({
      reference_number: reference,
      client_id: clientId,
      request_type: 'customs',
      status: 'pending_offers',
      origin_country: originCountry,
      destination_country: destinationCountry,
      origin_address: dto.originAddress ?? dto.portAirport ?? null,
      destination_address: dto.destinationAddress ?? dto.portAirport ?? null,
      origin_location_id: dto.originLocationId ?? null,
      destination_location_id: dto.destinationLocationId ?? null,
      goods_category: dto.goodsType,
      goods_description: dto.goodsDescription ?? dto.goodsType,
      goods_quantity: dto.goodsQuantity ?? null,
      goods_unit: dto.goodsUnit ?? null,
      commercial_value: dto.commercialValue,
      currency: (dto.currency ?? 'TND').slice(0, 3),
      invoice_number: dto.invoiceNumber ?? null,
      special_requirements: dto.notes ?? null,
      metadata: {
        portAirport: dto.portAirport,
        invoiceValue: dto.invoiceValue ?? null,
        origin_place_id: dto.originPlaceId ?? null,
        destination_place_id: dto.destinationPlaceId ?? null,
        workflow_step: 'CREATED',
      },
      submitted_at: new Date().toISOString(),
    });

    await this.supabase.insertRequestStatusHistory({
      request_id: request.id,
      previous_status: null,
      new_status: 'pending_offers',
      changed_by: clientId,
      reason: 'REQUEST_CREATED',
    });

    // Link documents the client staged via POST /documents/upload without a
    // requestId (user_documents) into request_documents. Failures are
    // isolated per document — a bad id must not fail request creation.
    if (dto.documentIds?.length) {
      await this.attachStagedDocuments(
        request.id,
        clientId,
        dto.documentIds,
      );
    }

    await this.supabase.createAuditLog({
      actorId: clientId,
      action: 'TRANSIT_CREATED',
      entity: 'Request',
      entityId: request.id,
      afterData: {
        reference,
        origin: dto.origin,
        destination: dto.destination,
      },
    });

    // Notify the client's own feed and every eligible approved provider.
    const goodsLabel = dto.goodsDescription ?? dto.goodsType;
    await this.notify(
      clientId,
      'REQUEST_CREATED',
      { ref: reference, description: goodsLabel },
      { request_id: request.id },
    );
    const eligibleUserIds = await this.findEligibleProviderUserIds(request);
    await this.notifyBatch(
      eligibleUserIds,
      'NEW_REQUEST',
      { ref: reference, description: goodsLabel },
      { request_id: request.id },
    );

    // Trigger smart provider matching + opportunity emails asynchronously.
    // The listener is fully failure-isolated: request creation must never
    // depend on matching or email delivery.
    this.eventEmitter?.emit('transit.request.submitted', {
      requestId: request.id,
    });

    return request;
  }

  /**
   * Copy staged user_documents rows into request_documents for a newly
   * created request, then soft-delete the staging rows. Only documents
   * uploaded by this client are linked; the storage object is reused via
   * file_path (same convention as offer document attachment).
   */
  private async attachStagedDocuments(
    requestId: string,
    clientId: string,
    documentIds: string[],
  ): Promise<void> {
    const types = await this.supabase
      .findAllDocumentTypes()
      .catch(() => [] as any[]);
    const typeByCode = new Map<string, any>(
      (types as any[]).map((t) => [t.code, t]),
    );
    const appliesToRequest = (dt: any): boolean => {
      const a = dt?.applies_to;
      const list = (Array.isArray(a) ? a : [a]).map((v: any) =>
        String(v ?? '').toLowerCase(),
      );
      return list.includes('request') || list.includes('any');
    };

    await Promise.all(
      documentIds.map(async (documentId) => {
        try {
          const doc = await this.supabase.findUserDocumentById(documentId);
          if (!doc || doc.deleted_at || doc.uploaded_by !== clientId) return;
          const dt = doc.description ? typeByCode.get(doc.description) : null;
          await this.supabase.createRequestDocument({
            request_id: requestId,
            uploaded_by: clientId,
            document_type_id:
              dt && appliesToRequest(dt) ? dt.id : null,
            file_name: doc.file_name,
            file_path: doc.file_path,
            mime_type: doc.mime_type,
            file_size: doc.file_size,
            description: doc.description,
          });
          await this.supabase.softDeleteUserDocument(documentId);
        } catch (error) {
          console.error(
            `Failed to attach staged document ${documentId} to request ${requestId}:`,
            (error as Error).message,
          );
        }
      }),
    );
  }

  async findAll(user: any) {
    const filter: Record<string, any> = {
      request_type: 'customs',
      deleted_at: null,
    };
    if (user.role === USER_ROLES.CLIENT) {
      filter.client_id = user.id;
    }

    // For providers, kick off the visibility-context chain (profile ->
    // offers + locations) BEFORE awaiting the requests query so it overlaps
    // that round trip instead of adding ~3 sequential round trips after it.
    // The same profile promise is shared with attachExecutionData, which
    // needs the provider profile id for the contact-unlock rule; the
    // underlying findOne is request-memoized so it is never duplicated.
    // providerVisibilityContext only depends on the user id/role, never on
    // the request list, so starting it early is safe.
    const providerProfilePromise =
      user.role === USER_ROLES.TRANSITAIRE
        ? this.supabase.findProviderProfileByUserId(user.id)
        : null;
    const providerCtxPromise = providerProfilePromise
      ? providerProfilePromise.then((profile) =>
          this.providerVisibilityContext(profile),
        )
      : null;
    // These promises now start before findRequests is awaited. If
    // findRequests (or anything earlier) throws, they would never be
    // awaited and a simultaneous rejection would surface as an
    // unhandledRejection. Attach no-op handlers so the rejection is always
    // "handled"; the original promises are still awaited below and propagate
    // errors to the caller exactly as before — this only covers the
    // early-exit path where the findRequests error is the one reported.
    providerProfilePromise?.catch(() => undefined);
    providerCtxPromise?.catch(() => undefined);

    const result = await this.supabase.findRequests({
      filter,
      orderBy: [{ column: 'created_at', ascending: false }],
      pageSize: 200,
    });

    const enriched = await this.attachExecutionData(
      result.data,
      user,
      providerProfilePromise ?? undefined,
    );
    if (providerCtxPromise) {
      return this.filterProviderVisible(enriched, await providerCtxPromise);
    }
    return enriched;
  }

  /**
   * Loads everything filterProviderVisible needs for one provider: profile
   * approval state, the provider's own offer request ids, and the location
   * ids / zone names used for open-request matching. Offers and locations
   * are fetched in parallel once the profile is known.
   */
  private async providerVisibilityContext(profile: any) {
    const profileId = profile?.id ?? null;
    const approved =
      profile?.verification_status === 'APPROVED' &&
      profile?.verification_status_consistent !== false;

    const [myOffers, locations] = profileId
      ? await Promise.all([
          this.supabase.findOffers({
            // Only request_id is consumed below — skip the full row payload.
            select: 'request_id',
            filter: { provider_profile_id: profileId },
            pageSize: 500,
          }),
          this.supabase
            .findProfessionalLocationsWithNames(profileId)
            .catch(() => []),
        ])
      : [{ data: [] }, []];

    const myRequestIds = new Set<string>(
      ((myOffers as any).data ?? []).map((o: any) => o.request_id),
    );
    const providerLocationIds = new Set(
      (locations as any[]).map((l) => Number(l.location_id)).filter(Boolean),
    );
    const providerZoneNames = (locations as any[])
      .map((l) => (l.location_name ?? '').toLowerCase())
      .filter(Boolean);

    return { profileId, approved, myRequestIds, providerLocationIds, providerZoneNames };
  }

  /**
   * Server-side scoping for providers (cahier §7.3): a transitaire sees
   *  - open requests (new / pending_offers / has_offers) matching their
   *    approved zones or professional locations, and only when their
   *    professional account is APPROVED;
   *  - requests they are already involved in (own offer or assigned dossier),
   *    regardless of verification or zone.
   */
  private filterProviderVisible(
    requests: any[],
    ctx: {
      profileId: string | null;
      approved: boolean;
      myRequestIds: Set<string>;
      providerLocationIds: Set<number>;
      providerZoneNames: string[];
    },
  ) {
    return requests.filter((r: any) => this.providerRequestVisible(r, ctx));
  }

  /**
   * Single-request variant of the provider visibility rule (cahier §7.3):
   * involved requests (own offer or assigned dossier) are always visible;
   * open requests additionally require an APPROVED profile and a zone or
   * location match.
   */
  private providerRequestVisible(
    r: any,
    ctx: {
      profileId: string | null;
      approved: boolean;
      myRequestIds: Set<string>;
      providerLocationIds: Set<number>;
      providerZoneNames: string[];
    },
  ): boolean {
    const { profileId, approved, myRequestIds, providerLocationIds, providerZoneNames } = ctx;
    const OPEN_STATUSES = ['new', 'pending_offers', 'has_offers'];
    if (myRequestIds.has(r.id)) return true;
    if (profileId && r.dossier?.provider_profile_id === profileId)
      return true;
    if (!approved || !OPEN_STATUSES.includes(r.status)) return false;

    const wantedLocationIds = [
      r.origin_location_id,
      r.destination_location_id,
    ]
      .filter((v: any) => v != null)
      .map(Number);
    if (wantedLocationIds.length) {
      if (wantedLocationIds.some((id) => providerLocationIds.has(id)))
        return true;
    }
    const wantedZones = [r.origin_address, r.destination_address]
      .filter(Boolean)
      .map((z: string) => String(z).trim().toLowerCase());
    if (!wantedZones.length) return true;
    return wantedZones.some((w) =>
      providerZoneNames.some(
        (z) => z === w || z.includes(w) || w.includes(z),
      ),
    );
  }

  /**
   * IDOR guard for single-transit reads by providers: the same visibility
   * rule applied to GET /transits must hold for GET /transits/:id and
   * GET /transits/:id/eligible-providers — a provider may not read a transit
   * they are neither involved in nor eligible for.
   */
  private async ensureProviderCanView(request: any, user: any) {
    const profile = await this.supabase.findProviderProfileByUserId(user.id);
    const ctx = await this.providerVisibilityContext(profile);
    // Involvement via the assigned dossier requires the execution file row;
    // involvement via own offers is already covered by ctx.myRequestIds.
    const file = await this.supabase
      .findExecutionFileByRequestId(request.id)
      .catch(() => null);
    const visible = this.providerRequestVisible(
      {
        ...request,
        dossier: file
          ? { provider_profile_id: file.provider_profile_id }
          : null,
      },
      ctx,
    );
    if (!visible) {
      throw new ForbiddenException('Accès non autorisé');
    }
  }

  async findOne(id: string, user: any) {
    const request = await this.supabase.findRequestById(id);
    if (!request || request.request_type !== 'customs' || request.deleted_at) {
      throw new NotFoundException('Demande de transit introuvable');
    }
    this.ensureAccess(request, user);
    if (PROVIDER_ROLES.includes(user.role)) {
      await this.ensureProviderCanView(request, user);
    }

    // Documents, execution data and the client-contact lookup are
    // independent once the request row is loaded — run them concurrently.
    const [documents, [enriched], client] = await Promise.all([
      this.supabase.findRequestDocuments(id),
      this.attachExecutionData([request], user),
      this.clientContactFor(request, user),
    ]);

    return {
      ...enriched,
      step: request.metadata?.workflow_step ?? 'CREATED',
      documents,
      client,
    };
  }

  /**
   * Batch-load execution files, stages and payments for a list of requests so
   * list screens can render progress/payment state without N+1 calls.
   */
  private async attachExecutionData(
    requests: any[],
    user: any,
    providerProfile?: Promise<any> | null,
  ) {
    if (!requests.length) return requests;
    const requestIds = requests.map((r: any) => r.id);

    // Resolve Tunisian-side location codes for client-side zone matching.
    const locationIds = [
      ...new Set(
        requests
          .flatMap((r: any) => [
            r.origin_location_id,
            r.destination_location_id,
          ])
          .filter((v: any) => v != null)
          .map(Number),
      ),
    ];

    // Round 1: everything that depends only on the request list (or on
    // nothing at all) runs concurrently — execution files, the commission
    // quote, referenced locations, and the provider profile lookup used by
    // the contact-unlock rule. When the caller already started the profile
    // lookup (findAll provider path), the shared promise is reused instead
    // of issuing a duplicate query.
    const [requestDocs, filesResult, commission, locations, providerProfileRow] =
      await Promise.all([
        // The app reads the attached document from the list, not only the detail.
        this.supabase.findMany<any>('request_documents', {
          filter: { request_id: { in: requestIds } },
          orderBy: [{ column: 'created_at', ascending: false }],
          pageSize: 1000,
        }),
        this.supabase.findMany<any>('execution_files', {
          filter: { request_id: { in: requestIds } },
          pageSize: 500,
        }),
        this.supabase
          .findCommissionSetting('customs')
          .catch(() => null),
        locationIds.length
          ? this.supabase
              .findLocationsByIds(locationIds)
              .catch(() => [] as any[])
          : Promise.resolve([] as any[]),
        user.role === USER_ROLES.TRANSITAIRE
          ? providerProfile !== undefined && providerProfile !== null
            ? providerProfile
            : this.supabase.findProviderProfileByUserId(user.id)
          : Promise.resolve(null),
      ]);
    const files = filesResult.data ?? [];
    const fileIds = files.map((f: any) => f.id);

    const [stagesResult, paymentsResult, offersResult, stageTemplates] =
      fileIds.length
        ? await Promise.all([
            this.supabase.findMany<any>('execution_stages', {
              filter: { execution_file_id: { in: fileIds } },
              pageSize: 2000,
            }),
            this.supabase.findMany<any>('payments', {
              filter: {
                execution_file_id: { in: fileIds },
                payment_type: 'trustmove_commission',
              },
              pageSize: 2000,
            }),
            this.supabase.findMany<any>('offers', {
              filter: {
                id: {
                  in: files.map((f: any) => f.selected_offer_id).filter(Boolean),
                },
              },
              pageSize: 500,
            }),
            // Stage titles live in execution_stage_templates.name_i18n —
            // fetch both active types once (small reference table) so raw
            // stage rows can be resolved to human-readable titles.
            Promise.all([
              this.supabase
                .findExecutionStageTemplates('customs')
                .catch(() => [] as any[]),
              this.supabase
                .findExecutionStageTemplates('transport')
                .catch(() => [] as any[]),
            ]).then(([a, b]) => [...a, ...b]),
          ])
        : [{ data: [] }, { data: [] }, { data: [] }, [] as any[]];

    const stagesByFile = new Map<string, any[]>();
    for (const s of stagesResult.data ?? []) {
      const arr = stagesByFile.get(s.execution_file_id) ?? [];
      arr.push(s);
      stagesByFile.set(s.execution_file_id, arr);
    }
    for (const arr of stagesByFile.values()) {
      arr.sort(
        (a: any, b: any) => (a.sequence_number ?? 0) - (b.sequence_number ?? 0),
      );
    }
    const paymentsByFile = new Map<string, any[]>();
    for (const p of paymentsResult.data ?? []) {
      const arr = paymentsByFile.get(p.execution_file_id) ?? [];
      arr.push(p);
      paymentsByFile.set(p.execution_file_id, arr);
    }
    const offerById = new Map(
      (offersResult.data ?? []).map((o: any) => [o.id, o]),
    );
    const templateById = new Map<any, any>(
      (stageTemplates as any[]).map((t: any) => [t.id, t]),
    );

    // Resolve provider display names for the selected offers and the
    // execution files in one batched query (profile + embedded user), so the
    // response can show the transporter name instead of a raw UUID.
    const providerProfileIds = [
      ...new Set(
        [
          ...files.map((f: any) => f.provider_profile_id),
          ...(offersResult.data ?? []).map((o: any) => o.provider_profile_id),
        ].filter(Boolean),
      ),
    ] as string[];
    const providerProfiles = providerProfileIds.length
      ? await this.supabase.findManyByIds<any>(
          'provider_profiles',
          providerProfileIds,
          '*,users!provider_profiles_user_id_fkey(id,first_name,last_name)',
        )
      : [];
    const providerNameById = new Map<string, string | null>(
      providerProfiles.map((p: any) => [
        p.id,
        this.providerDisplayName(p),
      ]),
    );

    const commissionRate = Number(commission?.commission_rate ?? 10);
    const locale = user?.preferredLanguage ?? 'fr';

    const fileByRequest = new Map(files.map((f: any) => [f.request_id, f]));

    const codeByLocationId = new Map<number, string>();
    for (const loc of locations as any[]) {
      codeByLocationId.set(loc.id, loc.code);
    }

    // Contact unlock: the provider whose offer was selected may see client PII.
    const providerProfileId = (providerProfileRow as any)?.id ?? null;

    const docsByRequest = new Map<string, any[]>();
    for (const d of requestDocs.data ?? []) {
      docsByRequest.set(d.request_id, [...(docsByRequest.get(d.request_id) ?? []), d]);
    }

    return Promise.all(
      requests.map(async (r: any) => {
        const file = fileByRequest.get(r.id) ?? null;
        const payments = file ? (paymentsByFile.get(file.id) ?? []) : [];
        const offer = file?.selected_offer_id
          ? offerById.get(file.selected_offer_id)
          : null;
        const succeeded =
          payments.find((p: any) => p.status === 'succeeded') ?? null;
        const pending =
          payments.find((p: any) =>
            ['pending', 'processing'].includes(p.status),
          ) ?? null;
        const quoteAmount =
          !succeeded && offer?.total_price != null
            ? Math.round(
                Number(offer.total_price) * (commissionRate / 100) * 1000,
              ) / 1000
            : null;
        const client =
          providerProfileId && file?.provider_profile_id === providerProfileId
            ? await this.clientContactFor(r, user, offer ?? undefined)
            : null;
        const selectedOffer = offer
          ? {
              id: offer.id,
              status: offer.status,
              total_price: offer.total_price ?? null,
              currency: offer.currency ?? null,
              service_duration_days: offer.service_duration_days ?? null,
              submitted_at: offer.submitted_at ?? null,
              expires_at: offer.expires_at ?? null,
              selected_at: offer.selected_at ?? null,
              provider_profile_id: offer.provider_profile_id ?? null,
              providerName:
                providerNameById.get(offer.provider_profile_id) ??
                offer.contact_name ??
                null,
            }
          : null;
        return {
          ...r,
          documents: docsByRequest.get(r.id) ?? [],
          origin_location_code:
            r.origin_location_id != null
              ? (codeByLocationId.get(Number(r.origin_location_id)) ?? null)
              : null,
          destination_location_code:
            r.destination_location_id != null
              ? (codeByLocationId.get(Number(r.destination_location_id)) ??
                null)
              : null,
          selectedOffer,
          dossier: file
            ? {
                ...file,
                providerName:
                  providerNameById.get(file.provider_profile_id) ?? null,
                stages: (stagesByFile.get(file.id) ?? []).map((s: any) =>
                  this.mapExecutionStage(s, templateById, locale),
                ),
              }
            : null,
          payments,
          payment: succeeded
            ? {
                status: 'succeeded',
                reference: succeeded.reference_number,
                amount: succeeded.amount,
              }
            : pending
              ? {
                  status: pending.status,
                  reference: pending.reference_number,
                  amount: pending.amount,
                }
              : quoteAmount != null
                ? { status: 'none', amount: quoteAmount, currency: 'TND' }
                : null,
          client,
        };
      }),
    );
  }

  /**
   * Client contact is only exposed to the request owner, admins, and the
   * provider whose offer was selected (contact unlock rule, cahier §7.1.4).
   */
  private async clientContactFor(
    request: any,
    user: any,
    knownOffer?: any,
  ) {
    const isOwner =
      user.role === USER_ROLES.CLIENT && request.client_id === user.id;
    const isAdmin = ADMIN_ROLES.includes(user.role);
    let isSelectedProvider = false;
    if (PROVIDER_ROLES.includes(user.role) && request.selected_offer_id) {
      // Callers that already batch-loaded the selected offer (attachExecutionData)
      // pass it in to avoid a redundant lookup; otherwise fetch it here.
      const offer =
        knownOffer !== undefined
          ? knownOffer
          : await this.supabase.findOfferRecordById(
              request.selected_offer_id,
            );
      if (offer) {
        const profileId = await this.supabase.findProviderProfileIdByUserId(
          user.id,
        );
        isSelectedProvider = offer.provider_profile_id === profileId;
      }
    }
    if (!isOwner && !isAdmin && !isSelectedProvider) return null;

    const [clientUser, clientProfile] = await Promise.all([
      this.supabase.findAuthUserById(request.client_id),
      this.supabase.findClientProfileByUserId(request.client_id),
    ]);
    if (!clientUser) return null;
    const fullName =
      clientProfile?.full_name ??
      [clientUser.first_name, clientUser.last_name].filter(Boolean).join(' ') ??
      null;
    return {
      id: clientUser.id,
      name: fullName,
      phone: clientUser.phone ?? null,
      email: clientUser.email ?? null,
    };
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

  /**
   * Fan-out variant of notify(): inserts one notification row per recipient in
   * a single bulk insert instead of one round-trip per user.
   */
  private async notifyBatch(
    userIds: string[],
    type: string,
    params: Record<string, string | number>,
    extra: Record<string, any> = {},
  ) {
    if (!userIds.length) return;
    try {
      const rows = userIds.map((userId) => ({
        user_id: userId,
        notification_type: type,
        title: type,
        body: JSON.stringify(params),
        locale: 'fr',
        channel: 'in_app',
        is_read: false,
        metadata: params,
        ...extra,
      }));
      await this.supabase.insert('notifications', rows);
    } catch {
      // Notification failures must never break the business operation.
    }
  }

  async updateStep(id: string, dto: UpdateTransitStepDto, user: any) {
    const request = await this.supabase.findRequestById(id);
    if (!request || request.request_type !== 'customs' || request.deleted_at) {
      throw new NotFoundException('Demande de transit introuvable');
    }
    this.ensureAccess(request, user);

    const metadata = { ...(request.metadata ?? {}) };
    const currentStep = metadata.workflow_step ?? 'CREATED';
    const currentIndex = STEP_ORDER.indexOf(currentStep);
    const targetIndex = STEP_ORDER.indexOf(dto.step);
    if (targetIndex !== currentIndex + 1) {
      throw new BadRequestException("Transition d'étape non autorisée");
    }

    metadata.workflow_step = dto.step;
    if (dto.notes) metadata.step_notes = dto.notes;

    return this.supabase.updateRequest(id, { metadata });
  }

  async remove(id: string, user: any) {
    const request = await this.supabase.findRequestById(id);
    if (!request || request.request_type !== 'customs' || request.deleted_at) {
      throw new NotFoundException('Demande de transit introuvable');
    }
    if (!ADMIN_ROLES.includes(user.role) && request.client_id !== user.id) {
      throw new ForbiddenException('Non autorisé');
    }
    return this.supabase.updateRequest(id, {
      deleted_at: new Date().toISOString(),
    });
  }

  /**
   * Zone matching: when the request carries Tunisian-side location ids, match
   * on professional_locations.location_id; otherwise fall back to location
   * name matching against origin/destination addresses. `locations` must be
   * the provider's professional_locations rows enriched with location_name
   * (see loadProviderLocationsByProfile / findProfessionalLocationsWithNames).
   */
  private providerMatchesRequest(
    request: any,
    locations: any[],
  ): boolean {
    const wantedLocationIds = [
      request.origin_location_id,
      request.destination_location_id,
    ]
      .filter((v: any) => v != null)
      .map(Number);

    if (wantedLocationIds.length) {
      const providerLocationIds = locations
        .map((l: any) => Number(l.location_id))
        .filter(Boolean);
      if (providerLocationIds.some((id) => wantedLocationIds.includes(id)))
        return true;
    }

    const wantedZones = [request.origin_address, request.destination_address]
      .filter(Boolean)
      .map((z: string) => z.trim().toLowerCase());
    if (!wantedZones.length) return true;
    const zones = locations
      .map((l: any) => (l.location_name ?? '').toLowerCase())
      .filter(Boolean);
    return wantedZones.some((w) =>
      zones.some((z) => z === w || z.includes(w) || w.includes(z)),
    );
  }

  /**
   * Batch-load professional locations (enriched with location display names)
   * for many provider profiles: two queries total instead of ~2 per provider.
   * Row order per profile matches findProfessionalLocationsByProvider
   * (primary first, then oldest) so consumers see identical data.
   */
  private async loadProviderLocationsByProfile(
    profileIds: string[],
  ): Promise<Map<string, any[]>> {
    const map = new Map<string, any[]>();
    const ids = [...new Set(profileIds.filter(Boolean))];
    if (!ids.length) return map;

    const rows = (await this.supabase.findProfessionalLocationsForProfiles(
      ids,
    )) as any[];
    const locationIds = [
      ...new Set(
        rows.map((r) => Number(r.location_id)).filter((n) => Number.isFinite(n)),
      ),
    ];
    const names = locationIds.length
      ? await this.supabase.findLocationNamesByIds(locationIds)
      : new Map<number, string>();

    for (const row of rows) {
      const arr = map.get(row.provider_profile_id) ?? [];
      arr.push({ ...row, location_name: names.get(row.location_id) ?? null });
      map.set(row.provider_profile_id, arr);
    }
    for (const arr of map.values()) {
      arr.sort((a: any, b: any) => {
        const primary =
          Number(b.is_primary ?? false) - Number(a.is_primary ?? false);
        if (primary !== 0) return primary;
        return String(a.created_at ?? '').localeCompare(
          String(b.created_at ?? ''),
        );
      });
    }
    return map;
  }

  /** user_ids of approved transitaires eligible for this request. */
  private async findEligibleProviderUserIds(request: any): Promise<string[]> {
    try {
      const profiles = await this.supabase.findEligibleProviderProfiles();
      const transitaires = profiles.filter(
        (p: any) => p.provider_type_id != null,
      );
      // users and locations both depend only on the profile list — fetch
      // them in parallel instead of paying two sequential round trips.
      const [users, locationsByProfile] = await Promise.all([
        this.supabase.findUsersByIds(
          transitaires.map((p: any) => p.user_id),
        ),
        // One batched locations query for every provider instead of one
        // professional_locations + locations lookup per provider profile.
        this.loadProviderLocationsByProfile(
          transitaires.map((p: any) => p.id),
        ),
      ]);
      const activeById = new Map(
        users
          .filter(
        (u: any) =>
          u.role === USER_ROLES.TRANSITAIRE && u.status === 'ACTIVE',
      )
          .map((u: any) => [u.id, u]),
      );
      const ids: string[] = [];
      for (const profile of transitaires) {
        if (!activeById.has(profile.user_id)) continue;
        if (
          this.providerMatchesRequest(
            request,
            locationsByProfile.get(profile.id) ?? [],
          )
        ) {
          ids.push(profile.user_id);
        }
      }
      return ids;
    } catch {
      return [];
    }
  }

  async getEligibleProviders(requestId: string, user: any) {
    const request = await this.supabase.findRequestById(requestId);
    if (!request || request.request_type !== 'customs' || request.deleted_at) {
      throw new NotFoundException('Demande introuvable');
    }
    if (
      user.role === USER_ROLES.CLIENT &&
      request.client_id !== user.id
    ) {
      throw new ForbiddenException('Accès non autorisé');
    }
    if (PROVIDER_ROLES.includes(user.role)) {
      await this.ensureProviderCanView(request, user);
    }

    const profiles = await this.supabase.findEligibleProviderProfiles();
    const transitaires = profiles.filter(
      (p: any) => p.provider_type_id != null,
    );
    // users and locations both depend only on the profile list — fetch
    // them in parallel instead of paying two sequential round trips.
    const [users, locationsByProfile] = await Promise.all([
      this.supabase.findUsersByIds(
        transitaires.map((p: any) => p.user_id),
      ),
      // Batch-load every provider's locations once (2 queries) instead of
      // ~3 queries per provider inside the loop.
      this.loadProviderLocationsByProfile(
        transitaires.map((p: any) => p.id),
      ),
    ]);
    const userById = new Map(users.map((u: any) => [u.id, u]));

    const eligible: any[] = [];
    for (const profile of transitaires) {
      const u = userById.get(profile.user_id);
      if (
        !u ||
        u.role !== USER_ROLES.TRANSITAIRE ||
        u.status !== 'ACTIVE'
      )
        continue;
      const locations = locationsByProfile.get(profile.id) ?? [];
      if (!this.providerMatchesRequest(request, locations)) continue;

      eligible.push({
        id: u.id,
        providerProfileId: profile.id,
        email: u.email,
        firstName: u.first_name,
        lastName: u.last_name,
        businessName: profile.legal_name ?? profile.trade_name ?? null,
        verificationStatus: profile.verification_status,
        zones: locations.map((l: any) => l.location_name).filter(Boolean),
      });
    }
    return eligible;
  }

  /** Display name for a provider profile (+ embedded users row). */
  private providerDisplayName(profile: any): string | null {
    const u = profile?.users ?? null;
    return (
      profile?.trade_name ??
      profile?.legal_name ??
      ([u?.first_name, u?.last_name].filter(Boolean).join(' ').trim() ||
        null)
    );
  }

  /** Resolve a name_i18n jsonb map ({fr, ar, en}) to a single locale. */
  private resolveI18n(i18n: any, locale: string): string | null {
    if (!i18n || typeof i18n !== 'object') return null;
    const pick =
      i18n[locale] ??
      i18n.fr ??
      i18n.ar ??
      i18n.en ??
      Object.values(i18n).find((v) => typeof v === 'string' && v);
    return typeof pick === 'string' && pick ? pick : null;
  }

  /**
   * Resolve a raw execution_stages row into an API-friendly stage: keeps all
   * stored fields and adds the human-readable template title (localized),
   * plus the template flags the UI needs for rendering.
   */
  private mapExecutionStage(
    stage: any,
    templateById: Map<any, any>,
    locale: string,
  ) {
    const tpl =
      templateById.get(stage.template_id) ??
      stage.execution_stage_templates ??
      null;
    const title =
      this.resolveI18n(tpl?.name_i18n, locale) ?? stage.code ?? null;
    return {
      ...stage,
      stageNumber: stage.sequence_number ?? null,
      title,
      templateName: title,
      allowsOutcome: tpl?.allows_outcome === true,
      isPaymentStage:
        tpl?.is_payment_stage === true || stage.is_payment_stage === true,
    };
  }

  private ensureAccess(request: any, user: any) {
    if (ADMIN_ROLES.includes(user.role)) return;
    if (
      user.role === USER_ROLES.CLIENT &&
      request.client_id !== user.id
    ) {
      throw new ForbiddenException('Vous ne voyez que vos propres demandes');
    }
    if (PROVIDER_ROLES.includes(user.role)) {
      // Providers may read requests to prepare offers; write ops are guarded
      // separately by offer ownership.
      return;
    }
  }
}
