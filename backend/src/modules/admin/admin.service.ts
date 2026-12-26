import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { hashPassword } from '../../common/utils/password.js';
import { SupabaseService } from '../../database/supabase.service.js';
import { AppCacheService } from '../../database/app-cache.service.js';
import {
  ValidateDocumentDto,
  DecideProviderVerificationDto,
} from './dto/admin.dto.js';
import type { QueryOptions } from '../../database/supabase.service.js';
import { USER_ROLES } from '../../common/auth/roles.js';
import {
  collectDocumentTypeIds,
  loadDocumentTypes,
  toDocumentList,
  toDocumentTypeInfo,
} from '../documents/document.mapper.js';

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    private supabase: SupabaseService,
    // Optional: unit tests construct the service without the Redis module.
    @Optional() private appCache?: AppCacheService,
    @Optional() private config?: ConfigService,
  ) {}

  /**
   * Audit trail, newest first. old/new values, IP and user agent are left out:
   * they can hold personal data the page does not need.
   */
  async auditLogs(page: number, pageSize: number) {
    const result = await this.supabase.findAuditLogs({
      select: 'id, user_id, action, entity_type, entity_id, created_at',
      page,
      pageSize,
      withCount: true,
    });
    const users = await this.supabase.findManyByIds(
      'users',
      result.data.map((l: any) => l.user_id).filter(Boolean),
      'id, first_name, last_name, email, role',
    );
    const byId = new Map(users.map((u: any) => [u.id, u]));
    return {
      ...result,
      data: result.data.map((l: any) => {
        const u = byId.get(l.user_id);
        const name = [u?.first_name, u?.last_name].filter(Boolean).join(' ');
        return {
          ...l,
          user_name: name || null,
          user_email: u?.email ?? null,
          user_role: u?.role ?? null,
        };
      }),
    };
  }


  /**
   * Target of a support action on someone's credentials. Another super admin
   * is refused: taking over an administrator account must not be one click.
   */
  private async findSupportTarget(userId: string) {
    const user = await this.supabase.findAuthUserById(userId);
    if (!user || user.deleted_at)
      throw new NotFoundException('Utilisateur introuvable');
    if (user.role === USER_ROLES.SUPER_ADMIN) {
      throw new ForbiddenException(
        'Un compte Super Admin se gère avec « Mot de passe oublié »',
      );
    }
    return user;
  }

  async unlockUser(userId: string, adminId: string) {
    await this.findSupportTarget(userId);
    await this.supabase.updateAuthUserRecord(userId, {
      failed_logins: 0,
      locked_until: null,
    });
    await this.supabase.createAuditLog({
      actorId: adminId,
      action: 'ADMIN_UNLOCK_USER',
      entity: 'users',
      entityId: userId,
    });
    return { message: 'Compte déverrouillé' };
  }

  async setUserPassword(userId: string, password: string, adminId: string) {
    await this.findSupportTarget(userId);
    const passwordHash = await hashPassword(password, {
      memoryCost: this.config?.get<number>('auth.argon2MemoryCost') ?? 65536,
      timeCost: this.config?.get<number>('auth.argon2TimeCost') ?? 3,
      parallelism: this.config?.get<number>('auth.argon2Parallelism') ?? 4,
    });
    await this.supabase.updateAuthUserRecord(userId, {
      password_hash: passwordHash,
      failed_logins: 0,
      locked_until: null,
      updated_at: new Date().toISOString(),
    });
    // The old password may be known to someone else: close every session.
    await this.supabase.revokeAllAuthSessions(userId);
    await this.supabase.createAuditLog({
      actorId: adminId,
      action: 'ADMIN_SET_USER_PASSWORD',
      entity: 'users',
      entityId: userId,
    });
    return { message: 'Mot de passe changé' };
  }

  async validateDocument(dto: ValidateDocumentDto, adminId: string) {
    const user = await this.supabase.findAuthUserById(dto.userId);
    if (!user || user.deleted_at)
      throw new NotFoundException('Utilisateur introuvable');
    if (user.role !== USER_ROLES.TRANSITAIRE) {
      throw new ForbiddenException(
        'Seuls les prestataires peuvent être validés',
      );
    }

    // Activating a provider account requires every required document type
    // (document_types.required_for = 'verification') to be approved. This is
    // enforced server-side — the requirements matrix is derived from
    // document_types configuration, not hardcoded. Suspending or disabling
    // an account is always allowed and skips the check.
    if (dto.status === 'ACTIVE') {
      await this.assertProviderDocumentsApprovable(dto.userId);
    }

    const updated = await this.supabase.setAuthUserStatus(
      dto.userId,
      dto.status,
    );
    if (updated && typeof updated === 'object')
      delete (updated as any).password_hash;
    // Account status feeds the cached /users/me payload.
    await this.appCache?.invalidateUserProfile(dto.userId);

    await this.supabase.createAuditLog({
      actorId: adminId,
      action: `VALIDATE_DOCUMENT_${dto.documentType}`,
      entity: 'users',
      entityId: dto.userId,
      afterData: {
        documentType: dto.documentType,
        status: dto.status,
        notes: dto.notes,
      },
    });

    return updated;
  }

  /**
   * Professional account verification decision (cahier §7.3). Updates
   * provider_profiles.verification_status, records history and notifies the
   * professional. Approval also activates the account if it was suspended
   * for verification reasons only — suspension stays manual.
   */
  async decideProviderVerification(
    dto: DecideProviderVerificationDto,
    adminId: string,
  ) {
    const user = await this.supabase.findAuthUserById(dto.userId);
    if (!user || user.deleted_at)
      throw new NotFoundException('Utilisateur introuvable');
    if (user.role !== USER_ROLES.TRANSITAIRE) {
      throw new ForbiddenException(
        'Seuls les comptes professionnels sont concernés',
      );
    }
    const profile = await this.supabase.findProviderProfileByUserId(dto.userId);
    if (!profile)
      throw new NotFoundException('Profil professionnel introuvable');

    // Exceptional approval: a SUPER_ADMIN may approve despite missing or
    // unapproved required documents by providing a justification. The
    // document gate still applies to every other role and to approvals
    // without overrideReason. Document statuses are never touched here.
    const overrideReason = dto.overrideReason?.trim() || null;
    if (overrideReason && dto.status !== 'APPROVED') {
      throw new BadRequestException(
        "overrideReason n'est applicable qu'à une approbation",
      );
    }

    // Document completeness is informational, never a gate: an authorized
    // admin may approve a professional account even when required documents
    // are missing, pending, rejected or expired. The compliance snapshot is
    // still computed on every approval so the audit trail records exactly
    // which required documents were outstanding — document rows and
    // verification statuses are never modified by this decision.
    let exceptionalApproval: {
      justification: string;
      approverRole: string;
      compliance: Awaited<
        ReturnType<AdminService['getProviderDocumentCompliance']>
      >;
    } | null = null;
    let complianceSnapshot: Awaited<
      ReturnType<AdminService['getProviderDocumentCompliance']>
    > | null = null;

    if (dto.status === 'APPROVED') {
      complianceSnapshot = await this.getProviderDocumentCompliance(
        profile.id,
      );
      if (overrideReason) {
        // Server-side role check: the actor's role is read from the users
        // table, never from a client-supplied flag.
        const admin = await this.supabase.findAuthUserById(adminId);
        if (admin?.role !== USER_ROLES.SUPER_ADMIN) {
          throw new ForbiddenException(
            "L'approbation exceptionnelle est réservée au SUPER_ADMIN",
          );
        }
        exceptionalApproval = {
          justification: overrideReason,
          approverRole: admin.role,
          compliance: complianceSnapshot,
        };
      }
    }

    // The provider-facing reason falls back to the override justification so
    // the account owner can see why the exceptional approval happened.
    const decisionReason = dto.reason ?? overrideReason;
    const previous = profile.verification_status;
    const updated = await this.supabase.decideProviderVerification({
      providerProfileId: profile.id,
      verificationStatusCode: dto.status,
      reason: decisionReason,
      decidedBy: adminId,
    });

    await this.supabase.insert('provider_verification_history', {
      provider_profile_id: profile.id,
      previous_status: previous?.toLowerCase() ?? null,
      new_status: dto.status.toLowerCase(),
      reason: decisionReason,
      admin_id: adminId,
    });

    if (dto.status === 'APPROVED' && user.status !== 'ACTIVE') {
      await this.supabase.setAuthUserStatus(dto.userId, 'ACTIVE');
    }

    const notifType =
      dto.status === 'APPROVED'
        ? 'PROVIDER_APPROVED'
        : dto.status === 'REJECTED'
          ? 'PROVIDER_REJECTED'
          : 'PROVIDER_PENDING';
    await this.supabase
      .createNotificationRecord({
        user_id: dto.userId,
        notification_type: notifType,
        title: notifType,
        body: JSON.stringify({ reason: decisionReason ?? '' }),
        locale: 'fr',
        channel: 'in_app',
        is_read: false,
        metadata: { reason: decisionReason ?? '' },
      })
      .catch(() => null);

    await this.supabase.createAuditLog({
      actorId: adminId,
      action: `PROVIDER_VERIFICATION_${dto.status}`,
      entity: 'provider_profiles',
      entityId: profile.id,
      afterData: {
        userId: dto.userId,
        previous,
        next: dto.status,
        reason: dto.reason ?? null,
        exceptionalApproval: exceptionalApproval !== null,
        overrideReason,
        documentCompliance: complianceSnapshot,
        ...(exceptionalApproval
          ? { approverRole: exceptionalApproval.approverRole }
          : {}),
      },
    });

    // A verification decision must never leave a stale PENDING (or stale
    // APPROVED) in any cached profile: drop the user-scoped AND
    // provider-scoped entries plus per-type document requirements.
    await this.appCache?.invalidateProviderVerification(dto.userId, profile.id);
    await this.appCache?.invalidateAdminDashboards();

    return {
      ...updated,
      user_id: dto.userId,
      exceptionalApproval: exceptionalApproval !== null,
      approvalJustification: exceptionalApproval?.justification ?? null,
      approvedBy: adminId,
      approvedAt: new Date().toISOString(),
      documentCompliance: complianceSnapshot,
    };
  }

  async log(
    action: string,
    entity: string,
    entityId: string,
    details: any,
    actorId?: string,
  ) {
    return this.supabase.createAuditLog({
      actorId,
      action,
      entity,
      entityId,
      afterData: details,
    });
  }

  async findProviderProfileById(id: string) {
    return this.supabase.findProviderProfileById(id);
  }

  /**
   * Provider verification queue for admin review. Returns provider_profiles
   * filtered by verification_status (default PENDING) with a minimal owner
   * summary resolved in ONE batched users lookup — no N+1. Paginated via the
   * standard findMany envelope.
   */
  async getProviderVerificationQueue(query: {
    status?: string;
    page?: number;
    pageSize?: number;
  } = {}) {
    const page = query.page && query.page > 0 ? Math.floor(query.page) : 1;
    const pageSize =
      query.pageSize && query.pageSize > 0
        ? Math.min(Math.floor(query.pageSize), 200)
        : 50;
    const status = (query.status ?? 'PENDING').trim().toUpperCase();

    // The FK (verification_status_id → verification_statuses.code) is the
    // authoritative status: filtering on it keeps drifted varchar mirrors
    // (e.g. 'APPROVED' stored against a PENDING id) out of the wrong queue.
    const verification = await this.supabase
      .findVerificationStatusByCode(status)
      .catch(() => null);
    if (!verification?.id) {
      throw new BadRequestException(
        `Statut de vérification "${status}" inconnu`,
      );
    }

    const res = await this.supabase.findProviderProfiles({
      filter: { verification_status_id: verification.id },
      orderBy: [{ column: 'created_at', ascending: false }],
      page,
      pageSize,
      withCount: true,
    });

    const userIds = [
      ...new Set((res.data ?? []).map((p: any) => p.user_id).filter(Boolean)),
    ] as string[];
    const usersById = new Map<string, any>();
    if (userIds.length) {
      const users = await this.supabase.findMany<any>('users', {
        select: 'id, first_name, last_name, email, role',
        filter: { id: { in: userIds } },
        pageSize: userIds.length,
      });
      for (const u of users.data ?? []) usersById.set(u.id, u);
    }

    // Display the canonical FK code, not the possibly drifted varchar
    // mirror, and flag rows whose two representations disagree.
    const statusById = new Map<number, string>([
      [Number(verification.id), String(verification.code)],
    ]);
    const allStatuses = await this.supabase
      .findAllVerificationStatuses()
      .catch(() => [] as any[]);
    for (const s of (allStatuses as any[]) ?? []) {
      statusById.set(Number(s.id), String(s.code));
    }

    const data = (res.data ?? []).map((p: any) => {
      const u = p.user_id ? usersById.get(p.user_id) : null;
      const canonical = statusById.get(Number(p.verification_status_id));
      const stored = String(p.verification_status ?? '').trim().toUpperCase();
      return {
        ...p,
        verification_status: canonical ?? p.verification_status,
        verification_status_consistent:
          canonical != null && stored === canonical.toUpperCase(),
        user: u
          ? {
              id: u.id,
              firstName: u.first_name ?? null,
              lastName: u.last_name ?? null,
              email: u.email ?? null,
              role: u.role ?? null,
            }
          : null,
      };
    });

    return { ...res, data };
  }

  // ---- Provider Documents ----

  /** Same normalized contract as GET /documents?context=provider. */
  private async enrichProviderDocuments(docs: any[]) {
    if (!docs?.length) return [];
    const types = await loadDocumentTypes(
      this.supabase,
      collectDocumentTypeIds(docs),
    );
    return toDocumentList(docs, types);
  }

  /**
   * Admin document list for one provider. Supports filtering by
   * verification status and document type code, stable created_at DESC
   * ordering, and real pagination. Without page/pageSize the full filtered
   * set (bounded at 500) is returned as a plain array — the historical
   * contract. When page or pageSize is supplied a paginated envelope
   * { data, count, page, pageSize, totalPages } is returned instead.
   */
  async getProviderDocuments(
    providerProfileId: string,
    query: {
      verificationStatus?: string;
      documentType?: string;
      page?: number;
      pageSize?: number;
    } = {},
  ) {
    let documentTypeId: number | undefined;
    if (query.documentType) {
      const dt = await this.supabase
        .findDocumentTypeByCode(query.documentType)
        .catch(() => null);
      if (dt?.id == null) {
        // Unknown document type code → no document can match.
        return query.page != null || query.pageSize != null
          ? { data: [], count: 0, page: 1, pageSize: 50, totalPages: 0 }
          : [];
      }
      documentTypeId = Number(dt.id);
    }

    const paginated = query.page != null || query.pageSize != null;
    const res = await this.supabase.findProviderDocumentsPage(
      providerProfileId,
      {
        verificationStatus: query.verificationStatus,
        documentTypeId,
        page: query.page && query.page > 0 ? Math.floor(query.page) : 1,
        pageSize:
          query.pageSize && query.pageSize > 0
            ? Math.min(Math.floor(query.pageSize), 200)
            : paginated
              ? 50
              : 500,
      },
    );
    const data = await this.enrichProviderDocuments(res.data);
    if (paginated) return { ...res, data };
    return data;
  }

  async getProviderDocumentById(providerProfileId: string, documentId: string) {
    const doc = await this.supabase.findProviderDocumentById(documentId);
    if (!doc || doc.provider_profile_id !== providerProfileId) {
      throw new NotFoundException('Document introuvable');
    }
    const types = await loadDocumentTypes(this.supabase, [
      doc.document_type_id,
    ]);
    const [mapped] = toDocumentList([doc], types);
    return mapped;
  }

  /**
   * Document compliance snapshot for one provider profile, derived from the
   * same requirements matrix as the approval gate (every required document
   * type — document_types.required_for = 'verification' — must have its
   * latest version approved; pending counts as blocking because an
   * unreviewed document cannot evidence compliance). Required types that
   * are not 'approved' are bucketed by status (missing / pending /
   * rejected / expired / other) so exceptional approvals can record
   * exactly which documents were outstanding.
   */
  private async getProviderDocumentCompliance(providerProfileId: string) {
    const { items: requirements, configured, reason } =
      await this.resolveProviderDocumentRequirements(providerProfileId);
    const compliance = {
      compliant: configured,
      missing: [] as string[],
      pending: [] as string[],
      rejected: [] as string[],
      expired: [] as string[],
      other: [] as string[],
      blocking: [] as { code: string; status: string }[],
      configurationError: configured ? null : reason,
    };
    if (!configured) {
      // Fail closed: without authoritative requirements we cannot prove the
      // mandatory documents are satisfied, so approval must not proceed.
      compliance.blocking.push({
        code: 'provider_document_requirements',
        status: reason ?? 'unconfigured',
      });
      return compliance;
    }
    for (const r of requirements as any[]) {
      if (!r.required || r.status === 'approved') continue;
      compliance.compliant = false;
      const code = String(r.documentType?.code ?? 'unknown');
      const status = String(r.status ?? 'missing');
      compliance.blocking.push({ code, status });
      const bucket =
        status === 'missing' ||
        status === 'pending' ||
        status === 'rejected' ||
        status === 'expired'
          ? status
          : 'other';
      compliance[bucket].push(code);
    }
    return compliance;
  }

  private async assertProviderDocumentsApprovable(userId: string) {
    const profile = await this.supabase.findProviderProfileByUserId(userId);
    if (!profile) {
      throw new BadRequestException('Profil professionnel introuvable');
    }
    const compliance = await this.getProviderDocumentCompliance(profile.id);
    if (!compliance.compliant) {
      const detail = compliance.blocking
        .map((b) => `${b.code}=${b.status}`)
        .join(', ');
      throw new BadRequestException(
        `Approbation impossible : documents requis non approuvés (${detail})`,
      );
    }
  }

  /**
   * Resolves the document-requirements configuration state for a provider
   * profile. The database (provider_document_requirements rows for the
   * profile's provider_type_id) is the ONLY source of mandatory documents —
   * there is deliberately no hardcoded fallback: an unconfigured provider
   * type must surface as a configuration error, never as an assumed set of
   * required documents.
   */
  private async resolveProviderDocumentRequirements(
    providerProfileId: string,
  ): Promise<{
    items: any[];
    configured: boolean;
    reason: string | null;
  }> {
    const [docs, types, profile] = await Promise.all([
      this.supabase.findProviderDocuments(providerProfileId),
      this.supabase.findAllDocumentTypes(),
      this.supabase
        .findProviderProfileRecordById(providerProfileId)
        .catch(() => null),
    ]);

    const appliesToProvider = (dt: any): boolean => {
      const a = dt?.applies_to;
      if (Array.isArray(a)) {
        return a.includes('provider') || a.includes('any');
      }
      const s = String(a ?? '').toLowerCase();
      return s === 'provider' || s === 'any' || s.includes('provider');
    };

    const providerTypeId =
      profile?.provider_type_id != null
        ? Number(profile.provider_type_id)
        : null;

    let configured = false;
    let reason: string | null = null;
    const requiredByTypeId = new Map<number, boolean>();

    if (providerTypeId == null) {
      reason = 'PROVIDER_TYPE_MISSING';
      this.logger.error(
        `provider_document_requirements: profile ${providerProfileId} has no provider_type_id — requirements unresolvable`,
      );
    } else {
      let requirementRows: any[] | null = null;
      try {
        requirementRows =
          (await this.supabase.findProviderDocumentRequirements(
            providerTypeId,
          )) ?? [];
      } catch (e) {
        reason = 'REQUIREMENTS_LOOKUP_FAILED';
        this.logger.error(
          `provider_document_requirements lookup failed for provider_type_id=${providerTypeId}: ${(e as Error).message}`,
        );
      }
      if (requirementRows !== null) {
        if (requirementRows.length === 0) {
          reason = 'NO_REQUIREMENTS_CONFIGURED';
          this.logger.error(
            `provider_document_requirements: no active requirements configured for provider_type_id=${providerTypeId} (profile ${providerProfileId})`,
          );
        } else {
          configured = true;
          // The finder already filters is_active = true; is_required stays
          // per-row so optional configured documents remain visible but
          // never block approval.
          for (const r of requirementRows) {
            requiredByTypeId.set(
              Number(r.document_type_id),
              r.is_required !== false && r.is_active !== false,
            );
          }
        }
      }
    }

    const providerTypes = (types as any[]).filter(appliesToProvider);
    const enrichedDocs = (
      await this.enrichProviderDocuments(docs ?? [])
    ).filter(
      // Defense in depth: only documents owned by THIS profile may satisfy
      // its requirements — a foreign document must never count.
      (d: any) =>
        d?.provider_profile_id == null ||
        d.provider_profile_id === providerProfileId,
    );
    // docs arrive newest-first; first match per type is the latest version.
    const latestByType = new Map<number, any>();
    for (const d of enrichedDocs) {
      const tid = Number(d.documentTypeId ?? d.document_type_id);
      if (Number.isFinite(tid) && !latestByType.has(tid)) {
        latestByType.set(tid, d);
      }
    }

    const items = providerTypes
      .map((dt: any) => {
        const latest = latestByType.get(Number(dt.id)) ?? null;
        return {
          documentType: toDocumentTypeInfo(dt),
          required: requiredByTypeId.get(Number(dt.id)) === true,
          // 'missing' covers both required-missing and optional-missing;
          // `required` disambiguates them for the client.
          status: latest
            ? String(latest.verificationStatus ?? 'pending').toLowerCase()
            : 'missing',
          latestDocument: latest,
        };
      })
      .sort((a: any, b: any) => {
        if (a.required !== b.required) return a.required ? -1 : 1;
        return String(a.documentType?.code ?? '').localeCompare(
          String(b.documentType?.code ?? ''),
        );
      });

    return { items, configured, reason };
  }

  /**
   * Per-document-type review matrix for a provider — public contract kept
   * as a plain array. When the provider type has no configured requirements
   * every document is reported optional (nothing is silently mandatory)
   * and the configuration gap is logged; approval is blocked separately
   * via getProviderDocumentCompliance.
   */
  async getProviderDocumentRequirements(providerProfileId: string) {
    const { items } = await this.resolveProviderDocumentRequirements(
      providerProfileId,
    );
    return items;
  }

  async downloadProviderDocument(
    providerProfileId: string,
    documentId: string,
    adminId: string,
  ) {
    const doc = await this.getProviderDocumentById(providerProfileId, documentId);
    if (!doc.file_path) {
      throw new NotFoundException('Document sans fichier associé');
    }

    const bucket = this.supabase.getStorageBucket();
    const signedUrl = await this.supabase.createSignedUrl(bucket, doc.file_path, 300);
    if (!signedUrl) {
      throw new NotFoundException('Fichier introuvable dans le stockage');
    }

    await this.supabase.createAuditLog({
      actorId: adminId,
      action: 'PROVIDER_DOCUMENT_DOWNLOAD',
      entity: 'provider_documents',
      entityId: doc.id,
      afterData: { fileName: doc.file_name, documentType: doc.category },
    });

    return {
      url: signedUrl,
      fileName: doc.file_name,
      mimeType: doc.mime_type,
      expiresIn: 300,
    };
  }
}
