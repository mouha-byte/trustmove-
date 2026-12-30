import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';
import { UpdateDossierStageDto } from './dto/dossier.dto.js';
import { ADMIN_ROLES, PROVIDER_ROLES, USER_ROLES } from '../../common/auth/roles.js';

const STAGE_STATUS = {
  NOT_STARTED: 'not_started',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed',
} as const;

@Injectable()
export class ExecutionDossiersService {
  constructor(private supabase: SupabaseService) {}

  /**
   * Execution files are created automatically when a client selects an offer
   * (see OffersService.select). This endpoint is kept for compatibility and
   * returns the existing file for a selected offer.
   */
  async createFromOffer(offerId: string, user: any) {
    const offer = await this.supabase.findOfferRecordById(offerId);
    if (!offer) {
      throw new NotFoundException('Offre introuvable');
    }
    // Ownership: only the request owner, the offer's provider, or an admin
    // may retrieve the dossier — the offer UUID alone is not authorization.
    const request = offer.request_id
      ? await this.supabase.findRequestById(offer.request_id)
      : null;
    const isOwner = request?.client_id === user?.id;
    const isAdmin = ADMIN_ROLES.includes(user?.role);
    let isOfferProvider = false;
    if (PROVIDER_ROLES.includes(user?.role)) {
      const profileId =
        await this.supabase.findProviderProfileIdByUserId(user.id);
      isOfferProvider = offer.provider_profile_id === profileId;
    }
    if (!isOwner && !isAdmin && !isOfferProvider) {
      throw new ForbiddenException('Accès non autorisé');
    }
    if (offer.status !== 'selected') {
      throw new BadRequestException(
        "L'offre doit être acceptée pour créer un dossier",
      );
    }

    const existing = await this.supabase.findMany<any>('execution_files', {
      filter: { selected_offer_id: offerId },
      pageSize: 1,
    });
    const file = existing.data[0];
    if (!file) {
      throw new BadRequestException('Dossier introuvable pour cette offre');
    }
    const stages = (await this.supabase.findExecutionStages(file.id)).map((s) =>
      this.mapStage(s, user?.preferredLanguage ?? 'fr'),
    );
    return { ...file, stages };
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

  private mapStage(stage: any, locale = 'fr') {
    const i18n = stage.execution_stage_templates?.name_i18n ?? null;
    const title = this.resolveI18n(i18n, locale) ?? stage.code ?? null;
    return {
      ...stage,
      stageNumber: stage.sequence_number,
      title,
      templateName: title,
      allowsOutcome: stage.execution_stage_templates?.allows_outcome === true,
      isPaymentStage:
        stage.execution_stage_templates?.is_payment_stage === true ||
        stage.is_payment_stage === true,
    };
  }

  async findOne(id: string, userId: string, userRole: string, locale = 'fr') {
    const file = await this.supabase.findExecutionFileById(id);
    if (!file) {
      throw new NotFoundException('Dossier introuvable');
    }
    await this.ensureReadAccess(file, userId, userRole);

    const stages = (await this.supabase.findExecutionStages(id)).map((s) =>
      this.mapStage(s, locale),
    );
    return { ...file, stages };
  }

  async findByTransit(
    transitId: string,
    userId: string,
    userRole: string,
    locale = 'fr',
  ) {
    const file = await this.supabase.findExecutionFileByRequestId(transitId);
    if (!file) {
      throw new NotFoundException('Dossier introuvable');
    }
    await this.ensureReadAccess(file, userId, userRole);

    const stages = (await this.supabase.findExecutionStages(file.id)).map((s) =>
      this.mapStage(s, locale),
    );
    return { ...file, stages };
  }

  private async ensureReadAccess(file: any, userId: string, userRole: string) {
    if (ADMIN_ROLES.includes(userRole)) return;
    if (userRole === USER_ROLES.CLIENT) {
      const clientId = await this.requestClientId(file);
      if (clientId === userId) return;
    }
    if (PROVIDER_ROLES.includes(userRole)) {
      const providerProfileId =
        await this.supabase.findProviderProfileIdByUserId(userId);
      if (file.provider_profile_id === providerProfileId) return;
    }
    throw new ForbiddenException('Accès non autorisé');
  }

  private async requestClientId(file: any): Promise<string | null> {
    if (file.client_id) return file.client_id;
    const request = await this.supabase.findRequestById(file.request_id);
    return request?.client_id ?? null;
  }

  private async ensureWriteAccess(file: any, userId: string, userRole: string) {
    if (ADMIN_ROLES.includes(userRole)) return;
    if (PROVIDER_ROLES.includes(userRole)) {
      const providerProfileId =
        await this.supabase.findProviderProfileIdByUserId(userId);
      if (file.provider_profile_id !== providerProfileId) {
        throw new ForbiddenException('Accès non autorisé');
      }
      return;
    }
    throw new ForbiddenException('Modification de stage non autorisée');
  }

  private async getFileOrThrow(fileId: string) {
    const file = await this.supabase.findExecutionFileById(fileId);
    if (!file) {
      throw new NotFoundException('Dossier introuvable');
    }
    return file;
  }

  private async getStageForFile(fileId: string, sequenceNumber: number) {
    const stages = await this.supabase.findExecutionStages(fileId);
    const stage = stages.find((s: any) => s.sequence_number === sequenceNumber);
    if (!stage) {
      throw new NotFoundException('Stage introuvable');
    }
    return { stage, stages };
  }

  private isPaymentStage(stage: any): boolean {
    return (
      stage.execution_stage_templates?.is_payment_stage === true ||
      stage.is_payment_stage === true ||
      stage.update_mode === 'automatic'
    );
  }

  private async recordHistory(
    stage: any,
    previousStatus: string,
    newStatus: string,
    notes: string | null,
    exception: string | null,
    actorId: string,
  ) {
    await this.supabase.insertExecutionStageHistory({
      execution_stage_id: stage.id,
      previous_status: previousStatus,
      new_status: newStatus,
      previous_notes: stage.notes ?? null,
      new_notes: notes ?? stage.notes ?? null,
      exception_description: exception,
      updated_by: actorId,
    });
  }

  async transitionStage(
    fileId: string,
    sequenceNumber: number,
    action: 'START' | 'COMPLETE',
    dto: UpdateDossierStageDto,
    actorId: string,
    actorRole: string,
    locale = 'fr',
  ) {
    const file = await this.getFileOrThrow(fileId);
    if (file.status === 'completed' || file.status === 'cancelled') {
      throw new BadRequestException('Dossier clôturé');
    }
    await this.ensureWriteAccess(file, actorId, actorRole);

    const { stage, stages } = await this.getStageForFile(
      fileId,
      sequenceNumber,
    );

    // TrustMove payment stages are system-managed: professionals cannot touch them
    if (this.isPaymentStage(stage) && !ADMIN_ROLES.includes(actorRole)) {
      throw new ForbiddenException(
        'Ce stage est géré automatiquement par TrustMove',
      );
    }

    const now = new Date().toISOString();
    const idx = stages.findIndex((s: any) => s.id === stage.id);
    const previous = idx > 0 ? stages[idx - 1] : null;
    const allowsOutcome =
      stage.execution_stage_templates?.allows_outcome === true;
    const outcome =
      allowsOutcome && dto.outcome ? dto.outcome : (stage.outcome ?? null);

    if (action === 'START') {
      if (stage.status !== STAGE_STATUS.NOT_STARTED) {
        throw new BadRequestException('Ce stage ne peut pas être démarré');
      }
      if (previous && previous.status !== STAGE_STATUS.COMPLETED) {
        throw new BadRequestException(
          "Le stage précédent doit être complété d'abord",
        );
      }
      const notes = dto.remarks ?? stage.notes ?? null;
      await this.supabase.updateExecutionStageRecord(stage.id, {
        status: STAGE_STATUS.IN_PROGRESS,
        notes,
        exception_description:
          dto.exception ?? stage.exception_description ?? null,
        outcome,
        updated_by: actorId,
        started_at: now,
        last_updated_at: now,
      });
      await this.recordHistory(
        stage,
        stage.status,
        STAGE_STATUS.IN_PROGRESS,
        notes,
        dto.exception ?? null,
        actorId,
      );
    } else {
      if (stage.status !== STAGE_STATUS.IN_PROGRESS) {
        throw new BadRequestException(
          "Le stage doit être en cours avant d'être complété",
        );
      }
      const notes = dto.remarks ?? stage.notes ?? null;
      await this.supabase.updateExecutionStageRecord(stage.id, {
        status: STAGE_STATUS.COMPLETED,
        notes,
        exception_description:
          dto.exception ?? stage.exception_description ?? null,
        outcome,
        updated_by: actorId,
        completed_at: now,
        last_updated_at: now,
      });
      await this.recordHistory(
        stage,
        stage.status,
        STAGE_STATUS.COMPLETED,
        notes,
        dto.exception ?? null,
        actorId,
      );
    }

    // Choosing « Terminée » directly makes the app send start then complete:
    // the client already got the notification for this step, do not repeat it.
    const justStarted =
      action === 'COMPLETE' &&
      !!stage.started_at &&
      Date.now() - new Date(stage.started_at).getTime() < 15_000;
    if (!justStarted) await this.notifyStageUpdate(file, stage, actorId);

    // Auto-close the file when the final stage is completed.
    if (action === 'COMPLETE') {
      const fresh = await this.supabase.findExecutionStages(fileId);
      // Step 11 « Fin de mission » is no longer shown: completing step 10 ends it too.
      const last = fresh.find((s: any) => s.sequence_number === 11);
      if (sequenceNumber === 10 && last && last.status !== STAGE_STATUS.COMPLETED) {
        await this.supabase.updateExecutionStageRecord(last.id, {
          status: STAGE_STATUS.COMPLETED,
          updated_by: actorId,
          completed_at: now,
          last_updated_at: now,
        });
        await this.recordHistory(last, last.status, STAGE_STATUS.COMPLETED, last.notes ?? null, null, actorId);
        last.status = STAGE_STATUS.COMPLETED;
      }
      const allDone =
        fresh.length > 0 &&
        fresh.every((s: any) => s.status === STAGE_STATUS.COMPLETED);
      if (allDone && file.status !== 'completed') {
        await this.supabase.updateExecutionFile(fileId, {
          status: 'completed',
          completed_at: now,
          updated_at: now,
        });
        const request = await this.supabase.findRequestById(file.request_id);
        if (request && !['completed', 'cancelled'].includes(request.status)) {
          await this.supabase.updateRequest(request.id, {
            status: 'completed',
            updated_at: now,
          });
          await this.supabase.insertRequestStatusHistory({
            request_id: request.id,
            previous_status: request.status,
            new_status: 'completed',
            changed_by: actorId,
            reason: 'EXECUTION_CLOSED',
          });
        }
        await this.notifyClient(file, 'FILE_COMPLETED', {});
      }
    }

    return this.findOne(fileId, actorId, actorRole, locale);
  }

  private async notifyStageUpdate(file: any, stage: any, actorId: string) {
    const request = await this.supabase.findRequestById(file.request_id);
    if (!request?.client_id) return;
    await this.notifyClient(file, 'STAGE_UPDATED', {
      ref: request.reference_number,
      step: stage.sequence_number,
    });
  }

  private async notifyClient(
    file: any,
    type: string,
    params: Record<string, string | number>,
  ) {
    try {
      const request = await this.supabase.findRequestById(file.request_id);
      if (!request?.client_id) return;
      params = { ref: request.reference_number, ...params };
      await this.supabase.createNotificationRecord({
        user_id: request.client_id,
        notification_type: type,
        title: type,
        body: JSON.stringify(params),
        locale: 'fr',
        channel: 'in_app',
        is_read: false,
        metadata: params,
        request_id: request.id,
        execution_file_id: file.id,
      });
    } catch {
      // Notification failures must never break stage transitions.
    }
  }

  async updateStage(
    dossierId: string,
    stageNumber: number,
    dto: UpdateDossierStageDto,
    updatedBy: string,
    userRole: string,
    locale = 'fr',
  ) {
    if (dto.stageNumber !== stageNumber) {
      throw new BadRequestException('Numéro de stage invalide');
    }
    return this.transitionStage(
      dossierId,
      stageNumber,
      'START',
      dto,
      updatedBy,
      userRole,
      locale,
    );
  }

  async completeStage(
    dossierId: string,
    stageNumber: number,
    dto: UpdateDossierStageDto,
    updatedBy: string,
    userRole: string,
    locale = 'fr',
  ) {
    if (dto.stageNumber !== stageNumber) {
      throw new BadRequestException('Numéro de stage invalide');
    }
    return this.transitionStage(
      dossierId,
      stageNumber,
      'COMPLETE',
      dto,
      updatedBy,
      userRole,
      locale,
    );
  }

  async getHistory(dossierId: string, userId: string, userRole: string) {
    const file = await this.getFileOrThrow(dossierId);
    await this.ensureReadAccess(file, userId, userRole);
    return this.supabase.findExecutionFileStageHistory(dossierId);
  }

  async closeDossier(id: string, userId: string, userRole: string) {
    const file = await this.getFileOrThrow(id);
    await this.ensureWriteAccess(file, userId, userRole);

    const stages = await this.supabase.findExecutionStages(id);
    const allCompleted = stages.every(
      (s: any) => s.status === STAGE_STATUS.COMPLETED,
    );
    if (!allCompleted) {
      throw new BadRequestException(
        'Tous les stages doivent être complétés avant la clôture',
      );
    }

    const now = new Date().toISOString();
    const updated = await this.supabase.updateExecutionFile(id, {
      status: 'completed',
      completed_at: now,
      updated_at: now,
    });

    const request = await this.supabase.findRequestById(file.request_id);
    if (request && request.status !== 'cancelled') {
      await this.supabase.updateRequest(request.id, {
        status: 'completed',
        updated_at: now,
      });
      await this.supabase.insertRequestStatusHistory({
        request_id: request.id,
        previous_status: request.status,
        new_status: 'completed',
        changed_by: userId,
        reason: 'EXECUTION_CLOSED',
      });
    }

    return updated;
  }
}
