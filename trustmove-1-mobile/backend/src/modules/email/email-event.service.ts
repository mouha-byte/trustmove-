import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { SupabaseService } from '../../database/supabase.service.js';
import { EmailService } from './email.service.js';
import { EmailTemplateKey } from './email.types.js';

@Injectable()
export class EmailEventService implements OnModuleInit {
  private readonly logger = new Logger(EmailEventService.name);
  private readonly emailEnabled: boolean;

  constructor(
    private config: ConfigService,
    private eventEmitter: EventEmitter2,
    private supabase: SupabaseService,
    private emailService: EmailService,
  ) {
    this.emailEnabled =
      this.config.get<string>('email.deliveryEnabled', 'true') === 'true';
  }

  onModuleInit() {
    if (!this.emailEnabled) {
      this.logger.warn(
        'Email delivery is disabled - events will be logged but emails not sent',
      );
    }
    this.logger.log('Email event listeners registered');
  }

  // ============================================
  // AUTH EVENTS
  // ============================================

  @OnEvent('user.registered')
  async handleUserRegistered(payload: {
    userId: string;
    email: string;
    firstName: string;
    role: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';

    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.WELCOME,
      language,
      userId: payload.userId,
      relatedEntityType: 'user',
      relatedEntityId: payload.userId,
      // Brevo-side dedupe on top of the single-winner DB transition that
      // emits this event: a retried delivery can never double-send.
      idempotencyKey: `welcome:${payload.userId}`,
    });

    this.logger.log(`Welcome email sent for new user ${payload.userId}`);
  }

  @OnEvent('password.reset.requested')
  async handlePasswordResetRequested(payload: {
    userId: string;
    email: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendOtpEmail({
      to: payload.email,
      otp: '', // Will be filled by OTP service
      purpose: 'PASSWORD_RECOVERY',
      expirationMinutes: this.config.get<number>('otp.expirationMinutes', 5),
      language,
      userId: payload.userId,
    });
    this.logger.log(`Password reset OTP sent to ${payload.email}`);
  }

  @OnEvent('password.changed')
  async handlePasswordChanged(payload: {
    userId: string;
    email: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.PASSWORD_CHANGED,
      language,
      userId: payload.userId,
      relatedEntityType: 'password_reset',
    });
    this.logger.log(`Password changed confirmation sent to ${payload.email}`);
  }

  @OnEvent('login.new')
  async handleNewLogin(payload: {
    userId: string;
    email: string;
    clientIp: string;
    device: string;
    timestamp: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.LOGIN_NOTIFICATION,
      language,
      userId: payload.userId,
      relatedEntityType: 'login',
    });
    this.logger.log(`New login notification sent to ${payload.email}`);
  }

  @OnEvent('account.locked')
  async handleAccountLocked(payload: {
    userId: string;
    email: string;
    unlockMinutes: number;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.ACCOUNT_LOCKED,
      language,
      userId: payload.userId,
      relatedEntityType: 'account_security',
    });
    this.logger.log(`Account locked notification sent to ${payload.email}`);
  }

  @OnEvent('security.alert')
  async handleSecurityAlert(payload: {
    userId: string;
    email: string;
    alertMessage: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.SECURITY_ALERT,
      language,
      data: { alertMessage: payload.alertMessage },
      userId: payload.userId,
      relatedEntityType: 'security',
    });
    this.logger.log(`Security alert sent to ${payload.email}`);
  }

  // ============================================
  // CLIENT EVENTS
  // ============================================

  @OnEvent('transit.request.created')
  async handleTransitRequestCreated(payload: {
    userId: string;
    email: string;
    reference: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.TRANSIT_REQUEST_CREATED,
      language,
      userId: payload.userId,
      relatedEntityType: 'transit',
      relatedEntityId: payload.reference,
    });
    this.logger.log(`Transit request created email sent to ${payload.email}`);
  }

  @OnEvent('transit.request.updated')
  async handleTransitRequestUpdated(payload: {
    userId: string;
    email: string;
    reference: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.DOCUMENTS_RECEIVED,
      language,
      userId: payload.userId,
      relatedEntityType: 'transit',
      relatedEntityId: payload.reference,
    });
    this.logger.log(`Transit request updated email sent to ${payload.email}`);
  }

  @OnEvent('transit.offers.received')
  async handleNewOffersReceived(payload: {
    userId: string;
    email: string;
    reference: string;
    count: number;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.NEW_OFFERS_RECEIVED,
      language,
      userId: payload.userId,
      relatedEntityType: 'transit',
      relatedEntityId: payload.reference,
    });
    this.logger.log(`New offers email sent to ${payload.email}`);
  }

  @OnEvent('offer.expiring')
  async handleOfferExpiring(payload: {
    userId: string;
    email: string;
    reference: string;
    hoursLeft: number;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.OFFER_EXPIRING,
      language,
      userId: payload.userId,
      relatedEntityType: 'offer',
      relatedEntityId: payload.reference,
    });
    this.logger.log(`Offer expiring email sent to ${payload.email}`);
  }

  @OnEvent('offer.selected')
  async handleOfferSelected(payload: {
    userId: string;
    email: string;
    reference: string;
    offerId: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.OFFER_SELECTED,
      language,
      userId: payload.userId,
      relatedEntityType: 'offer',
      relatedEntityId: payload.offerId,
    });
    this.logger.log(`Offer selected email sent to ${payload.email}`);
  }

  @OnEvent('payment.succeeded')
  async handlePaymentSucceeded(payload: {
    userId: string;
    email: string;
    reference: string;
    amount: number;
    currency: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.PAYMENT_SUCCESS,
      language,
      userId: payload.userId,
      relatedEntityType: 'payment',
      relatedEntityId: payload.reference,
    });
    this.logger.log(`Payment success email sent to ${payload.email}`);
  }

  @OnEvent('payment.failed')
  async handlePaymentFailed(payload: {
    userId: string;
    email: string;
    reference: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.PAYMENT_FAILED,
      language,
      userId: payload.userId,
      relatedEntityType: 'payment',
      relatedEntityId: payload.reference,
    });
    this.logger.log(`Payment failed email sent to ${payload.email}`);
  }

  @OnEvent('dossier.created')
  async handleDossierCreated(payload: {
    userId: string;
    email: string;
    reference: string;
    dossierReference: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.DOSSIER_CREATED,
      language,
      userId: payload.userId,
      relatedEntityType: 'execution_dossier',
      relatedEntityId: payload.dossierReference,
    });
    this.logger.log(`Dossier created email sent to ${payload.email}`);
  }

  @OnEvent('dossier.stage.updated')
  async handleDossierStageUpdated(payload: {
    userId: string;
    email: string;
    reference: string;
    stageName: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.DOSSIER_STATUS_UPDATED,
      language,
      userId: payload.userId,
      relatedEntityType: 'execution_dossier',
      relatedEntityId: payload.reference,
    });
    this.logger.log(`Dossier stage updated email sent to ${payload.email}`);
  }

  @OnEvent('dossier.completed')
  async handleDossierCompleted(payload: {
    userId: string;
    email: string;
    reference: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.DOSSIER_COMPLETED,
      language,
      userId: payload.userId,
      relatedEntityType: 'execution_dossier',
      relatedEntityId: payload.reference,
    });
    this.logger.log(`Dossier completed email sent to ${payload.email}`);
  }

  @OnEvent('request.cancelled')
  async handleRequestCancelled(payload: {
    userId: string;
    email: string;
    reference: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.REQUEST_CANCELLED,
      language,
      userId: payload.userId,
      relatedEntityType: 'transit',
      relatedEntityId: payload.reference,
    });
    this.logger.log(`Request cancelled email sent to ${payload.email}`);
  }

  // ============================================
  // TRANSITAIRE EVENTS
  // ============================================

  @OnEvent('provider.registration.received')
  async handleProviderRegistrationReceived(payload: {
    userId: string;
    email: string;
    businessName: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.PROVIDER_REGISTRATION_RECEIVED,
      language,
      userId: payload.userId,
      relatedEntityType: 'provider_registration',
      relatedEntityId: payload.userId,
      idempotencyKey: `provider-registration:${payload.userId}`,
    });
    this.logger.log(`Provider registration email sent to ${payload.email}`);
  }

  @OnEvent('provider.documents.submitted')
  async handleProviderDocumentsSubmitted(payload: {
    userId: string;
    email: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.PROVIDER_DOCUMENTS_SUBMITTED,
      language,
      userId: payload.userId,
      relatedEntityType: 'provider_documents',
    });
    this.logger.log(
      `Provider documents submitted email sent to ${payload.email}`,
    );
  }

  @OnEvent('provider.approved')
  async handleProviderApproved(payload: {
    userId: string;
    email: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.PROVIDER_APPROVED,
      language,
      userId: payload.userId,
      relatedEntityType: 'provider_verification',
    });
    this.logger.log(`Provider approved email sent to ${payload.email}`);
  }

  @OnEvent('provider.rejected')
  async handleProviderRejected(payload: {
    userId: string;
    email: string;
    reason: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.PROVIDER_REJECTED,
      language,
      userId: payload.userId,
      relatedEntityType: 'provider_verification',
    });
    this.logger.log(`Provider rejected email sent to ${payload.email}`);
  }

  @OnEvent('provider.matching.request')
  async handleProviderMatchingRequest(payload: {
    userId: string;
    email: string;
    reference: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.NEW_MATCHING_REQUEST,
      language,
      userId: payload.userId,
      relatedEntityType: 'transit',
      relatedEntityId: payload.reference,
    });
    this.logger.log(`New matching request email sent to ${payload.email}`);
  }

  @OnEvent('offer.submitted')
  async handleOfferSubmitted(payload: {
    userId: string;
    email: string;
    reference: string;
    offerId: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.OFFER_SUBMITTED,
      language,
      userId: payload.userId,
      relatedEntityType: 'offer',
      relatedEntityId: payload.offerId,
    });
    this.logger.log(`Offer submitted email sent to ${payload.email}`);
  }

  @OnEvent('offer.accepted')
  async handleOfferAccepted(payload: {
    userId: string;
    email: string;
    reference: string;
    offerId: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.OFFER_ACCEPTED,
      language,
      userId: payload.userId,
      relatedEntityType: 'offer',
      relatedEntityId: payload.offerId,
    });
    this.logger.log(`Offer accepted email sent to ${payload.email}`);
  }

  @OnEvent('offer.not_selected')
  async handleOfferNotSelected(payload: {
    userId: string;
    email: string;
    reference: string;
    offerId: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.OFFER_NOT_SELECTED,
      language,
      userId: payload.userId,
      relatedEntityType: 'offer',
      relatedEntityId: payload.offerId,
    });
    this.logger.log(`Offer not selected email sent to ${payload.email}`);
  }

  @OnEvent('offer.expired')
  async handleOfferExpired(payload: {
    userId: string;
    email: string;
    reference: string;
    offerId: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.OFFER_EXPIRED,
      language,
      userId: payload.userId,
      relatedEntityType: 'offer',
      relatedEntityId: payload.offerId,
    });
    this.logger.log(`Offer expired email sent to ${payload.email}`);
  }

  @OnEvent('payment.status.updated')
  async handlePaymentStatusUpdate(payload: {
    userId: string;
    email: string;
    reference: string;
    status: string;
    locale?: string;
  }): Promise<void> {
    const language = payload.locale || 'fr';
    await this.emailService.sendBusinessEmail({
      to: payload.email,
      templateKey: EmailTemplateKey.PAYMENT_STATUS_UPDATE,
      language,
      userId: payload.userId,
      relatedEntityType: 'payment',
      relatedEntityId: payload.reference,
    });
    this.logger.log(`Payment status update email sent to ${payload.email}`);
  }

  // ============================================
  // ADMIN EVENTS
  // ============================================

  @OnEvent('admin.new_provider_review')
  async handleNewProviderReview(payload: {
    adminEmails: string[];
    businessName: string;
    providerId: string;
  }): Promise<void> {
    for (const email of payload.adminEmails) {
      await this.emailService.sendBusinessEmail({
        to: email,
        templateKey: EmailTemplateKey.NEW_PROVIDER_REVIEW,
        language: 'fr',
        relatedEntityType: 'provider_review',
        relatedEntityId: payload.providerId,
      });
    }
    this.logger.log(
      `New provider review admin email sent to ${payload.adminEmails.length} admins`,
    );
  }

  @OnEvent('admin.provider_documents_submitted')
  async handleProviderDocumentsSubmittedAdmin(payload: {
    adminEmails: string[];
    businessName: string;
    providerId: string;
  }): Promise<void> {
    for (const email of payload.adminEmails) {
      await this.emailService.sendBusinessEmail({
        to: email,
        templateKey: EmailTemplateKey.PROVIDER_DOCUMENTS_SUBMITTED_ADMIN,
        language: 'fr',
        relatedEntityType: 'provider_documents_review',
        relatedEntityId: payload.providerId,
      });
    }
    this.logger.log(
      `Provider documents admin email sent to ${payload.adminEmails.length} admins`,
    );
  }

  @OnEvent('admin.suspicious_auth')
  async handleSuspiciousAuthAdmin(payload: {
    adminEmails: string[];
    userId: string;
    timestamp: string;
  }): Promise<void> {
    for (const email of payload.adminEmails) {
      await this.emailService.sendBusinessEmail({
        to: email,
        templateKey: EmailTemplateKey.SUSPICIOUS_AUTH_ACTIVITY,
        language: 'fr',
        relatedEntityType: 'suspicious_auth',
        relatedEntityId: payload.userId,
      });
    }
    this.logger.log(
      `Suspicious auth admin email sent to ${payload.adminEmails.length} admins`,
    );
  }

  @OnEvent('admin.critical_payment_failure')
  async handleCriticalPaymentFailureAdmin(payload: {
    adminEmails: string[];
    paymentReference: string;
    amount: number;
    currency: string;
  }): Promise<void> {
    for (const email of payload.adminEmails) {
      await this.emailService.sendBusinessEmail({
        to: email,
        templateKey: EmailTemplateKey.CRITICAL_PAYMENT_FAILURE,
        language: 'fr',
        relatedEntityType: 'critical_payment',
        relatedEntityId: payload.paymentReference,
      });
    }
    this.logger.log(
      `Critical payment failure admin email sent to ${payload.adminEmails.length} admins`,
    );
  }

  @OnEvent('admin.email_delivery_failure')
  async handleEmailDeliveryFailureAdmin(payload: {
    adminEmails: string[];
    templateKey: EmailTemplateKey;
    recipient: string;
    errorCode: string;
  }): Promise<void> {
    for (const email of payload.adminEmails) {
      await this.emailService.sendBusinessEmail({
        to: email,
        templateKey: EmailTemplateKey.EMAIL_DELIVERY_FAILURE,
        language: 'fr',
        relatedEntityType: 'email_delivery',
      });
    }
    this.logger.log(
      `Email delivery failure admin email sent to ${payload.adminEmails.length} admins`,
    );
  }
}
