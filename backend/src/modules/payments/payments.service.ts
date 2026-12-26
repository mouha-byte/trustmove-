import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';
import {
  CreatePaymentDto,
  WebhookPaymentDto,
  ConfirmLocalPaymentDto,
  ReconcilePaymentsDto,
} from './dto/payment.dto.js';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { ClicToPayService } from './clictopay.service.js';
import { KonnectService } from './konnect.service.js';
import { ADMIN_ROLES, PROVIDER_ROLES, USER_ROLES } from '../../common/auth/roles.js';

const TERMINAL_STATUSES = ['succeeded', 'failed', 'cancelled', 'refunded'];
const CANCELLABLE_STATUSES = ['pending', 'processing'];

// Live-schema status mapping (payments.status CHECK constraint).
const WEBHOOK_STATUS_MAP: Record<string, string> = {
  SUCCESS: 'succeeded',
  COMPLETED: 'succeeded',
  PAID: 'succeeded',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  CANCELED: 'cancelled',
  REFUNDED: 'refunded',
  EXPIRED: 'cancelled',
};

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private supabase: SupabaseService,
    private config: ConfigService,
    private konnectService: KonnectService,
    private clicToPay: ClicToPayService,
  ) {}

  private verifyWebhookSignature(
    payload: string,
    signature: string | undefined,
    secret: string,
  ): boolean {
    if (!signature || !secret) return false;
    const expected = crypto
      .createHmac('sha256', secret)
      .update(payload)
      .digest('hex');
    try {
      return crypto.timingSafeEqual(
        Buffer.from(signature, 'hex'),
        Buffer.from(expected, 'hex'),
      );
    } catch {
      return false;
    }
  }

  private async resolveExecutionFile(requestId: string) {
    const file = await this.supabase.findExecutionFileByRequestId(requestId);
    if (!file) {
      throw new BadRequestException(
        "Aucun dossier d'exécution pour cette demande — sélectionnez d'abord une offre",
      );
    }
    return file;
  }

  /** Server-side TrustMove commission quote for a request's selected offer. */
  async quote(requestId: string, user: any) {
    const file = await this.supabase.findExecutionFileByRequestId(requestId);
    if (!file?.selected_offer_id) {
      throw new BadRequestException(
        'Aucune offre sélectionnée pour cette demande',
      );
    }
    const request = await this.supabase.findRequestById(requestId);
    if (request?.client_id !== user.id && !ADMIN_ROLES.includes(user.role)) {
      throw new ForbiddenException('Accès non autorisé');
    }
    const quote = await this.computeQuote(file);
    return {
      ...quote,
      gatewayAvailable:
        this.clicToPay.isConfigured() || this.konnectService.isConfigured(),
    };
  }

  private async computeQuote(file: any) {
    const [offer, commission] = await Promise.all([
      this.supabase.findOfferRecordById(file.selected_offer_id),
      this.supabase.findCommissionSetting('customs').catch(() => null),
    ]);
    const rate = Number(commission?.commission_rate ?? 10);
    const base = Number(offer?.total_price ?? 0);
    const amount = Math.round(base * (rate / 100) * 1000) / 1000;
    return {
      amount,
      currency: commission?.currency ?? 'TND',
      commissionRate: rate,
      commissionBase: base,
      offerId: file.selected_offer_id,
    };
  }

  /**
   * Create the TrustMove commission payment. The amount is always computed
   * server-side from the selected offer and commission_settings — the client
   * cannot influence it. Idempotent per execution file.
   */
  async create(dto: CreatePaymentDto, payerId: string) {
    const executionFile = await this.resolveExecutionFile(dto.requestId);

    if (!executionFile.selected_offer_id) {
      throw new BadRequestException(
        'Aucune offre sélectionnée pour ce dossier',
      );
    }
    if (executionFile.selected_offer_id !== dto.offerId) {
      throw new BadRequestException(
        "L'offre spécifiée ne correspond pas au dossier",
      );
    }

    const request = await this.supabase.findRequestById(dto.requestId);
    if (
      request?.client_id !== payerId &&
      !ADMIN_ROLES.includes(
        (await this.supabase.findAuthUserById(payerId))?.role,
      )
    ) {
      throw new ForbiddenException(
        "Vous n'êtes pas le propriétaire de cette demande",
      );
    }

    // Idempotency: an active commission payment already exists for this file.
    const existingPayments = await this.supabase.findPaymentsByExecutionFile(
      executionFile.id,
    );
    const commissions = (existingPayments ?? []).filter(
      (p: any) => p.payment_type === 'trustmove_commission',
    );
    // Refresh ClicToPay payments first, so that a payment already collected is
    // never charged twice and an expired session does not block a new attempt.
    for (let i = 0; i < commissions.length; i++) {
      if (commissions[i].status !== 'succeeded') {
        commissions[i] = await this.syncClicToPay(commissions[i]);
      }
    }
    const paid = commissions.find((p: any) => p.status === 'succeeded');
    if (paid) return { ...paid, duplicate: true };

    const useClicToPay =
      dto.type === 'ONLINE' && this.clicToPay.isConfigured();
    const active = commissions.find(
      (p: any) => !TERMINAL_STATUSES.includes(p.status),
    );
    if (active) {
      // Created before the gateway was available: open the page for it now.
      if (useClicToPay && !active.provider_transaction_id) {
        return this.startClicToPay(active, executionFile);
      }
      this.logger.log(
        `Active payment already exists for file ${executionFile.id}`,
      );
      return {
        ...active,
        transactions: await this.supabase.findPaymentTransactions(active.id),
        duplicate: true,
      };
    }

    const q = await this.computeQuote(executionFile);
    if (!(q.amount > 0)) {
      throw new BadRequestException('Montant de commission invalide');
    }

    const paymentMethod = dto.type === 'LOCAL' ? 'local' : 'electronic';
    const wantsGateway =
      dto.type === 'ONLINE' &&
      !useClicToPay &&
      this.konnectService.isConfigured();
    const reference = `TM-P-${Date.now().toString(36).toUpperCase()}${Math.floor(
      Math.random() * 36 ** 3,
    )
      .toString(36)
      .toUpperCase()}`;

    const payment = await this.supabase.createPaymentRecord({
      reference_number: reference,
      execution_file_id: executionFile.id,
      client_id: payerId,
      provider_profile_id: executionFile.provider_profile_id,
      payment_type: 'trustmove_commission',
      payment_method: paymentMethod,
      status: wantsGateway || useClicToPay ? 'processing' : 'pending',
      amount: q.amount,
      currency: q.currency,
      commission_rate: q.commissionRate,
      commission_base: q.commissionBase,
      payment_provider: useClicToPay
        ? 'clictopay'
        : wantsGateway
          ? 'konnect'
          : null,
      gateway_response: dto.notes ? { notes: dto.notes } : {},
    });

    await this.supabase.insertPaymentTransaction({
      payment_id: payment.id,
      transaction_type: 'initiated',
      amount: q.amount,
      response_data: { method: paymentMethod, requestType: dto.requestType },
      created_by: payerId,
    });

    if (useClicToPay) return this.startClicToPay(payment, executionFile);

    // Initialize the gateway when ONLINE + Konnect is configured.
    if (wantsGateway) {
      try {
        const appUrl = this.config.get<string>(
          'app.frontendUrl',
          this.config.get<string>('FRONTEND_URL', ''),
        );
        const konnectResponse = await this.konnectService.initializePayment({
          amount: q.amount,
          currency: q.currency,
          reference,
          description: `TrustMove commission — dossier ${executionFile.reference_number}`,
          webhookUrl: `${appUrl}/api/payments/webhook/konnect`,
          returnUrl: `${appUrl}/payment/success?ref=${reference}`,
          cancelUrl: `${appUrl}/payment/cancel?ref=${reference}`,
          metadata: {
            executionFileId: executionFile.id,
            paymentId: payment.id,
          },
        });

        await this.supabase.updatePaymentRecord(payment.id, {
          provider_transaction_id: konnectResponse.id,
          gateway_reference: konnectResponse.paymentUrl,
          gateway_response: {
            ...(payment.gateway_response ?? {}),
            konnectId: konnectResponse.id,
            initialized: true,
          },
        });

        return {
          ...payment,
          provider_transaction_id: konnectResponse.id,
          gateway_reference: konnectResponse.paymentUrl,
          paymentUrl: konnectResponse.paymentUrl,
        };
      } catch (error) {
        this.logger.error(
          `Konnect initialization failed: ${(error as Error).message}`,
        );
        await this.supabase.updatePaymentRecord(payment.id, {
          status: 'failed',
          failure_reason: 'GATEWAY_INIT_FAILED',
        });
        throw new BadRequestException(
          "Échec de l'initialisation du paiement en ligne",
        );
      }
    }

    return payment;
  }

  /** Register the payment at ClicToPay and return it with its page URL. */
  private async startClicToPay(payment: any, executionFile: any) {
    try {
      const publicUrl = (
        this.config.get<string>('app.publicUrl', '') ||
        `http://localhost:${this.config.get<number>('app.port', 3000)}`
      ).replace(/\/+$/, '');
      const order = await this.clicToPay.register({
        orderNumber: payment.reference_number,
        amount: payment.amount,
        currency: payment.currency,
        description: `TrustMove - dossier ${executionFile.reference_number}`,
        returnUrl: `${publicUrl}/api/payments/clictopay/return/${payment.reference_number}`,
      });
      const update = {
        status: 'processing',
        payment_method: 'electronic',
        payment_provider: 'clictopay',
        provider_transaction_id: order.orderId,
        gateway_reference: order.formUrl,
      };
      await this.supabase.updatePaymentRecord(payment.id, update);
      return { ...payment, ...update, paymentUrl: order.formUrl };
    } catch (error) {
      this.logger.error(
        `ClicToPay initialization failed: ${(error as Error).message}`,
      );
      await this.supabase.updatePaymentRecord(payment.id, {
        status: 'failed',
        failure_reason: 'GATEWAY_INIT_FAILED',
      });
      throw new BadRequestException(
        "Échec de l'initialisation du paiement en ligne",
      );
    }
  }

  /**
   * Bring a ClicToPay payment up to date with the gateway, the only source of
   * truth. Returns the payment unchanged when the gateway cannot be reached.
   */
  private async syncClicToPay(payment: any): Promise<any> {
    if (
      payment.payment_provider !== 'clictopay' ||
      !payment.provider_transaction_id ||
      payment.status === 'succeeded' ||
      payment.status === 'refunded' ||
      !this.clicToPay.isConfigured()
    ) {
      return payment;
    }
    try {
      const order = await this.clicToPay.fetchOrder(
        payment.provider_transaction_id,
      );
      if (order.state === 'processing') return payment;
      if (
        order.state === 'succeeded' &&
        !this.clicToPay.matches(order, payment)
      ) {
        this.logger.error(
          `ClicToPay order does not match payment ${payment.reference_number}: not confirmed`,
        );
        return payment;
      }
      return await this.applyStatusTransition(payment, order.state, null, {
        gatewayConfirmed: true,
        payload: { ...order, reason: order.message ?? undefined },
      });
    } catch (error) {
      this.logger.warn(
        `ClicToPay status unavailable for ${payment.reference_number}: ${(error as Error).message}`,
      );
      return payment;
    }
  }

  /** The client's browser comes back from ClicToPay (public endpoint). */
  async clicToPayReturn(reference: string): Promise<string> {
    const payment =
      await this.supabase.findPaymentByReferenceNumber(reference);
    if (!payment) throw new NotFoundException('Paiement introuvable');
    return (await this.syncClicToPay(payment)).status;
  }

  async findAll(user: any, options: { page?: number; pageSize?: number } = {}) {
    const { page = 1, pageSize = 20 } = options;

    if (ADMIN_ROLES.includes(user.role)) {
      const result = await this.supabase.findMany<any>('payments', {
        orderBy: [{ column: 'created_at', ascending: false }],
        page,
        pageSize,
        withCount: true,
      });
      return { ...result, data: await this.withAdminLabels(result.data) };
    }
    if (user.role === USER_ROLES.CLIENT) {
      return this.supabase.findPaymentsByClient(user.id, {
        orderBy: [{ column: 'created_at', ascending: false }],
        page,
        pageSize,
        withCount: true,
      });
    }
    if (PROVIDER_ROLES.includes(user.role)) {
      const providerProfileId =
        await this.supabase.findProviderProfileIdByUserId(user.id);
      if (!providerProfileId)
        return { data: [], count: 0, page, pageSize, totalPages: 0 };
      return this.supabase.findMany<any>('payments', {
        filter: { provider_profile_id: providerProfileId },
        orderBy: [{ column: 'created_at', ascending: false }],
        page,
        pageSize,
        withCount: true,
      });
    }
    return { data: [], count: 0, page, pageSize, totalPages: 0 };
  }

  /** Client name and request reference shown on the admin payments page. */
  private async withAdminLabels(payments: any[]): Promise<any[]> {
    const ids = (rows: any[], key: string) =>
      rows.map((r) => r[key]).filter(Boolean);
    const [files, clients] = await Promise.all([
      this.supabase.findManyByIds(
        'execution_files',
        ids(payments, 'execution_file_id'),
        'id, request_id',
      ),
      this.supabase.findManyByIds(
        'users',
        ids(payments, 'client_id'),
        'id, first_name, last_name, email',
      ),
    ]);
    const requests = await this.supabase.findManyByIds(
      'requests',
      ids(files, 'request_id'),
      'id, reference_number, goods_description',
    );
    const byId = (rows: any[]) => new Map(rows.map((r) => [r.id, r]));
    const [fileById, clientById, requestById] = [files, clients, requests].map(byId);
    return payments.map((p) => {
      const request = requestById.get(fileById.get(p.execution_file_id)?.request_id);
      const client = clientById.get(p.client_id);
      const name = [client?.first_name, client?.last_name].filter(Boolean).join(' ');
      return {
        ...p,
        client_name: name || client?.email || null,
        request_id: request?.id ?? null,
        request_reference: request?.reference_number ?? null,
        goods_description: request?.goods_description ?? null,
      };
    });
  }

  private async ensurePaymentAccess(payment: any, user: any) {
    if (ADMIN_ROLES.includes(user.role)) return;
    if (
      user.role === USER_ROLES.CLIENT &&
      payment.client_id === user.id
    )
      return;
    if (PROVIDER_ROLES.includes(user.role)) {
      const providerProfileId =
        await this.supabase.findProviderProfileIdByUserId(user.id);
      if (payment.provider_profile_id === providerProfileId) return;
    }
    throw new ForbiddenException('Accès non autorisé');
  }

  async findOne(id: string, user: any) {
    const payment = await this.supabase.findPaymentWithTransactions(id);
    if (!payment) throw new NotFoundException('Paiement introuvable');
    await this.ensurePaymentAccess(payment, user);
    if (TERMINAL_STATUSES.includes(payment.status)) return payment;
    return {
      ...(await this.syncClicToPay(payment)),
      transactions: payment.transactions,
    };
  }

  /**
   * Apply a verified payment status transition and, on success, complete the
   * TrustMove payment stage (stage 7) of the execution file.
   */
  private async applyStatusTransition(
    payment: any,
    newStatus: string,
    actorId: string | null,
    opts: {
      verifiedLocally?: boolean;
      /** Read from the gateway itself: money collected late still counts. */
      gatewayConfirmed?: boolean;
      transactionType?: string;
      gatewayRef?: string | null;
      payload?: any;
    } = {},
  ) {
    const latePayment =
      opts.gatewayConfirmed &&
      newStatus === 'succeeded' &&
      ['failed', 'cancelled'].includes(payment.status);
    if (
      TERMINAL_STATUSES.includes(payment.status) &&
      payment.status !== newStatus &&
      !latePayment
    ) {
      this.logger.warn(
        `Ignoring transition ${payment.status} → ${newStatus} for ${payment.reference_number}`,
      );
      return payment;
    }
    if (payment.status === newStatus) return payment;

    const now = new Date().toISOString();
    const update: Record<string, any> = { status: newStatus, updated_at: now };
    if (newStatus === 'succeeded') {
      update.paid_at = now;
      if (opts.verifiedLocally) {
        update.verified_by = actorId;
        update.verified_at = now;
      }
    }
    if (opts.gatewayRef) update.provider_transaction_id = opts.gatewayRef;
    if (opts.payload) {
      update.gateway_response = {
        ...(payment.gateway_response ?? {}),
        lastWebhook: opts.payload,
      };
    }
    if (newStatus === 'failed' && opts.payload?.reason) {
      update.failure_reason = String(opts.payload.reason).slice(0, 500);
    }

    // Conditional on the status we read: when the return page and the app's
    // polling arrive together, only one of them applies the transition.
    const [updated] = await this.supabase.update(
      'payments',
      { id: payment.id, status: payment.status },
      update,
    );
    if (!updated) return this.supabase.findPaymentRecordById(payment.id);
    await this.supabase.insertPaymentTransaction({
      payment_id: payment.id,
      transaction_type:
        opts.transactionType ??
        (newStatus === 'succeeded'
          ? 'confirmed'
          : newStatus === 'failed'
            ? 'failed'
            : 'initiated'),
      amount: payment.amount,
      response_data: opts.payload ?? {},
      created_by: actorId ?? undefined,
    });

    if (newStatus === 'succeeded') {
      await this.completePaymentStage(payment, actorId);
    }
    return updated;
  }

  /** Mark the is_payment_stage execution stage as completed. */
  private async completePaymentStage(payment: any, actorId: string | null) {
    try {
      const file = await this.supabase.findExecutionFileById(
        payment.execution_file_id,
      );
      if (!file || file.status === 'completed' || file.status === 'cancelled')
        return;
      const stages = await this.supabase.findExecutionStages(file.id);
      const stage = stages.find(
        (s: any) =>
          s.execution_stage_templates?.is_payment_stage === true ||
          s.is_payment_stage === true ||
          s.update_mode === 'automatic',
      );
      if (!stage) return;

      // In production a database trigger completes this stage as soon as the
      // payment succeeds. The notifications below must still be sent: this runs
      // once per payment (see the conditional update in applyStatusTransition).
      if (stage.status !== 'completed') {
        const now = new Date().toISOString();
        await this.supabase.updateExecutionStageRecord(stage.id, {
          status: 'completed',
          notes: stage.notes ?? `Paiement ${payment.reference_number} confirmé`,
          updated_by: actorId ?? payment.client_id,
          started_at: stage.started_at ?? now,
          completed_at: now,
          last_updated_at: now,
        });
        await this.supabase.insertExecutionStageHistory({
          execution_stage_id: stage.id,
          previous_status: stage.status,
          new_status: 'completed',
          previous_notes: stage.notes ?? null,
          new_notes:
            stage.notes ?? `Paiement ${payment.reference_number} confirmé`,
          exception_description: null,
          updated_by: actorId ?? payment.client_id,
        });
      }

      const request = await this.supabase.findRequestById(file.request_id);
      if (request?.client_id) {
        await this.supabase.createNotificationRecord({
          user_id: request.client_id,
          notification_type: 'PAYMENT_CONFIRMED',
          title: 'PAYMENT_CONFIRMED',
          body: JSON.stringify({
            ref: request.reference_number,
            fee: payment.amount,
          }),
          locale: 'fr',
          channel: 'in_app',
          is_read: false,
          metadata: { ref: request.reference_number, fee: payment.amount },
          request_id: request.id,
          payment_id: payment.id,
        });
      }
      if (file.provider_profile_id) {
        const profile = await this.supabase.findProviderProfileRecordById(
          file.provider_profile_id,
        );
        if (profile?.user_id) {
          await this.supabase.createNotificationRecord({
            user_id: profile.user_id,
            notification_type: 'PAYMENT_CONFIRMED',
            title: 'PAYMENT_CONFIRMED',
            body: JSON.stringify({
              ref: request?.reference_number ?? '',
              fee: payment.amount,
            }),
            locale: 'fr',
            channel: 'in_app',
            is_read: false,
            metadata: {
              ref: request?.reference_number ?? '',
              fee: payment.amount,
            },
            request_id: file.request_id,
            payment_id: payment.id,
          });
        }
      }
    } catch (error) {
      this.logger.error(
        `Payment stage completion failed: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Generic webhook handler with signature verification.
   */
  async webhook(dto: WebhookPaymentDto, rawPayload: string) {
    const payment = await this.supabase.findPaymentByReferenceNumber(
      dto.reference,
    );
    if (!payment) throw new NotFoundException('Paiement introuvable');

    if (TERMINAL_STATUSES.includes(payment.status)) {
      this.logger.log(
        `Webhook ignored for terminal state payment: ${payment.reference_number}`,
      );
      return { received: true, duplicate: true };
    }

    // ClicToPay has no signed webhook: its payments are only confirmed by
    // asking the gateway (syncClicToPay).
    if (payment.payment_provider === 'clictopay') {
      throw new ForbiddenException('Webhook non pris en charge');
    }

    const allowedProviders = ['generic', 'konnect', 'stripe', 'paypal', 'test'];
    const provider = dto.provider ?? payment.payment_provider ?? 'generic';
    if (!allowedProviders.includes(provider)) {
      this.logger.warn(`Invalid provider for webhook: ${provider}`);
      throw new ForbiddenException('Fournisseur de paiement non autorisé');
    }

    const secret = this.config.get<string>(
      `payment.webhookSecrets.${provider}`,
      this.config.get<string>('payment.webhookSecret', ''),
    );
    // Without a configured secret nothing can be trusted: reject.
    if (!this.verifyWebhookSignature(rawPayload, dto.signature, secret)) {
      this.logger.warn(
        `Invalid webhook signature for payment: ${payment.reference_number}`,
      );
      throw new ForbiddenException('Signature de webhook invalide');
    }

    const newStatus =
      WEBHOOK_STATUS_MAP[String(dto.status ?? '').toUpperCase()] ?? 'pending';
    const providerRef = dto.payload?.transactionId ?? dto.payload?.id ?? null;

    const updated = await this.applyStatusTransition(payment, newStatus, null, {
      gatewayRef: providerRef,
      payload: dto.payload ?? {},
      transactionType:
        newStatus === 'succeeded'
          ? 'confirmed'
          : newStatus === 'failed'
            ? 'failed'
            : 'authorized',
    });
    return { received: true, payment: updated };
  }

  /**
   * Admin manual validation for LOCAL payments only.
   */
  async adminValidate(
    id: string,
    status: ConfirmLocalPaymentDto['status'],
    adminId: string,
    dto?: ConfirmLocalPaymentDto,
  ) {
    const payment = await this.supabase.findPaymentRecordById(id);
    if (!payment) throw new NotFoundException('Paiement introuvable');

    if (payment.payment_method !== 'local') {
      throw new BadRequestException(
        'Validation manuelle réservée aux paiements locaux',
      );
    }

    const statusMap: Record<string, string> = {
      COMPLETED: 'succeeded',
      CANCELLED: 'cancelled',
      FAILED: 'failed',
    };
    const newStatus = statusMap[String(status ?? '').toUpperCase()];
    if (!newStatus)
      throw new BadRequestException('Statut de paiement invalide');

    if (
      !CANCELLABLE_STATUSES.includes(payment.status) &&
      payment.status !== newStatus
    ) {
      throw new BadRequestException(
        `Impossible de passer de ${payment.status} à ${newStatus}`,
      );
    }

    return this.applyStatusTransition(payment, newStatus, adminId, {
      verifiedLocally: newStatus === 'succeeded',
      transactionType:
        newStatus === 'succeeded'
          ? 'verified_locally'
          : newStatus === 'failed'
            ? 'failed'
            : 'initiated',
      payload: { notes: dto?.notes ?? 'Admin manual validation' },
    });
  }

  /**
   * Konnect-specific webhook with proper signature verification.
   */
  async konnectWebhook(dto: WebhookPaymentDto, rawPayload: string) {
    const payment = await this.supabase.findPaymentByReferenceNumber(
      dto.reference,
    );
    if (!payment) throw new NotFoundException('Paiement introuvable');

    if (TERMINAL_STATUSES.includes(payment.status)) {
      return { received: true, duplicate: true };
    }

    const valid = this.konnectService.verifyWebhookSignature(
      rawPayload,
      dto.signature ?? '',
    );
    if (!valid) {
      this.logger.warn(
        `Invalid Konnect webhook signature for payment: ${payment.reference_number}`,
      );
      throw new ForbiddenException('Signature de webhook Konnect invalide');
    }

    const mapped = this.konnectService
      .mapKonnectStatus(dto.status ?? '')
      .toLowerCase();
    const newStatus = WEBHOOK_STATUS_MAP[mapped.toUpperCase()] ?? 'pending';
    const providerRef = dto.payload?.transactionId ?? dto.payload?.id ?? null;

    const updated = await this.applyStatusTransition(payment, newStatus, null, {
      gatewayRef: providerRef,
      payload: dto.payload ?? {},
      transactionType:
        newStatus === 'succeeded'
          ? 'confirmed'
          : newStatus === 'failed'
            ? 'failed'
            : 'authorized',
    });
    return { received: true, payment: updated };
  }

  /**
   * Payment reconciliation summary for a period (admin tool).
   */
  async reconcile(dto: ReconcilePaymentsDto, adminId: string) {
    const start =
      dto.startDate ?? new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const end = dto.endDate ?? new Date().toISOString();
    const result = await this.supabase.findMany<any>('payments', {
      filter: {
        created_at: { gte: start, lte: end },
        ...(dto.provider ? { payment_provider: dto.provider } : {}),
      },
      pageSize: 1000,
      withCount: true,
    });
    const byStatus: Record<string, number> = {};
    for (const p of result.data ?? []) {
      byStatus[p.status] = (byStatus[p.status] ?? 0) + 1;
    }
    await this.supabase.createAuditLog({
      actorId: adminId,
      action: 'PAYMENT_RECONCILIATION_RUN',
      entity: 'Payment',
      entityId: 'batch',
      afterData: {
        start,
        end,
        provider: dto.provider ?? null,
        byStatus,
        count: result.count,
      },
    });
    return {
      start,
      end,
      provider: dto.provider ?? null,
      byStatus,
      count: result.count,
    };
  }

  /**
   * Verify payment status directly with Konnect (server-to-server).
   */
  async verifyWithGateway(paymentId: string) {
    const payment = await this.supabase.findPaymentRecordById(paymentId);
    if (!payment) throw new NotFoundException('Paiement introuvable');

    if (payment.payment_provider === 'clictopay') {
      const { status } = await this.syncClicToPay(payment);
      return status === payment.status
        ? { reconciled: false, state: status }
        : { reconciled: true, oldState: payment.status, newState: status };
    }
    if (
      payment.payment_provider !== 'konnect' ||
      !payment.provider_transaction_id
    ) {
      throw new BadRequestException('Paiement non traité via Konnect');
    }
    if (!this.konnectService.isConfigured()) {
      throw new BadRequestException('Service Konnect non configuré');
    }

    const konnectStatus = await this.konnectService.verifyPayment(
      payment.provider_transaction_id,
    );
    const mapped = WEBHOOK_STATUS_MAP[konnectStatus.status] ?? 'pending';

    if (mapped !== payment.status) {
      await this.applyStatusTransition(payment, mapped, null, {
        gatewayRef:
          konnectStatus.providerTransactionId ??
          payment.provider_transaction_id,
        payload: { verified: true, konnectStatus },
        transactionType:
          mapped === 'succeeded'
            ? 'confirmed'
            : mapped === 'failed'
              ? 'failed'
              : 'authorized',
      });
      return {
        reconciled: true,
        oldState: payment.status,
        newState: mapped,
        konnectStatus,
      };
    }
    return { reconciled: false, state: payment.status, konnectStatus };
  }

  /**
   * Cancel a pending payment (client can cancel their own pending payment)
   */
  async cancelPayment(id: string, userId: string, reason?: string) {
    let payment = await this.supabase.findPaymentRecordById(id);
    if (!payment) throw new NotFoundException('Paiement introuvable');

    if (
      payment.client_id !== userId &&
      !ADMIN_ROLES.includes(
        (await this.supabase.findAuthUserById(userId))?.role,
      )
    ) {
      throw new ForbiddenException(
        'Vous ne pouvez annuler que vos propres paiements',
      );
    }
    // The card may have been charged a moment ago: ask the gateway first.
    payment = await this.syncClicToPay(payment);
    if (!CANCELLABLE_STATUSES.includes(payment.status)) {
      throw new BadRequestException(
        `Impossible d'annuler un paiement dans l'état ${payment.status}`,
      );
    }

    return this.applyStatusTransition(payment, 'cancelled', userId, {
      transactionType: 'initiated',
      payload: { reason: reason ?? 'Cancelled by client' },
    });
  }
}
