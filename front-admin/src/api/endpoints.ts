/**
 * Centralized API endpoint definitions.
 *
 * The NestJS backend registers a global prefix of `api` (src/main.ts:81),
 * so every route is served under /api/.... The production base URL is read
 * from VITE_API_BASE_URL and must never be hardcoded here.
 */

export const API_PREFIX = 'api';

export const ENDPOINTS = {
  // --- Auth ---
  auth: {
    registerClient: 'auth/register/client',
    registerProvider: 'auth/register/provider',
    login: 'auth/login',
    refresh: 'auth/refresh',
    logout: 'auth/logout',
    me: 'auth/me',
    forgotPassword: 'auth/forgot-password',
    verifyResetOtp: 'auth/verify-reset-otp',
    resendResetOtp: 'auth/resend-reset-otp',
    resetPassword: 'auth/reset-password',
    emailOtpRequest: 'auth/email-otp/request',
    emailOtpVerify: 'auth/email-otp/verify',
  },
  // --- Users ---
  users: {
    me: 'users/me',
    updateMe: 'users/me',
    list: 'users',
    byId: (id: string) => `users/${id}`,
    updateStatus: (id: string) => `users/${id}/status`,
    providerProfile: 'users/me/provider-profile',
    validateProvider: 'users/provider/me/validate',
  },
  // --- Transits (requests/bookings) ---
  transits: {
    list: 'transits',
    create: 'transits',
    byId: (id: string) => `transits/${id}`,
    remove: (id: string) => `transits/${id}`,
    eligibleProviders: (id: string) => `transits/${id}/eligible-providers`,
    step: (id: string) => `transits/${id}/step`,
  },
  // --- Offers ---
  offers: {
    list: 'offers',
    create: 'offers',
    byId: (id: string) => `offers/${id}`,
    accept: (id: string) => `offers/${id}/accept`,
  },
  // --- Execution dossiers ---
  executionDossiers: {
    fromOffer: (offerId: string) => `execution-dossiers/from-offer/${offerId}`,
    byId: (id: string) => `execution-dossiers/${id}`,
    byTransit: (transitId: string) => `execution-dossiers/transit/${transitId}`,
    startStage: (dossierId: string, stageNumber: string | number) =>
      `execution-dossiers/${dossierId}/stages/${stageNumber}/start`,
    completeStage: (dossierId: string, stageNumber: string | number) =>
      `execution-dossiers/${dossierId}/stages/${stageNumber}/complete`,
    history: (dossierId: string) => `execution-dossiers/${dossierId}/history`,
    close: (id: string) => `execution-dossiers/${id}/close`,
  },
  // --- Payments ---
  payments: {
    list: 'payments',
    create: 'payments',
    quote: 'payments/quote',
    byId: (id: string) => `payments/${id}`,
    confirmLocal: (id: string) => `payments/${id}/confirm-local`,
    reconcile: 'payments/reconcile',
    verifyGateway: (id: string) => `payments/${id}/verify-gateway`,
    cancel: (id: string) => `payments/${id}/cancel`,
  },
  // --- Admin ---
  admin: {
    dashboard: 'admin/dashboard',
    auditLogs: 'admin/audit-logs',
    settings: 'admin/settings',
    updateSetting: 'admin/settings',
    validateDocument: 'admin/documents/validate',
    decideProviderVerification: 'admin/providers/verification',
    unlockUser: (id: string) => `admin/users/${id}/unlock`,
    setUserPassword: (id: string) => `admin/users/${id}/password`,
    providerDocuments: (providerProfileId: string) => `admin/providers/${providerProfileId}/documents`,
    providerDocumentRequirements: (providerProfileId: string) => `admin/providers/${providerProfileId}/document-requirements`,
    integrationsHealth: 'admin/integrations/health',
    // Admin catalog CRUD (SUPER_ADMIN). Deployed progressively by the backend.
    serviceTypes: 'admin/service-types',
    serviceType: (id: string | number) => `admin/service-types/${id}`,
    regions: 'admin/regions',
    region: (id: string | number) => `admin/regions/${id}`,
    locations: 'admin/locations',
    location: (id: string | number) => `admin/locations/${id}`,
    documentTypes: 'admin/document-types',
    documentType: (id: string | number) => `admin/document-types/${id}`,
    formFields: 'admin/form-fields',
    formField: (id: string | number) => `admin/form-fields/${id}`,
    notificationTemplates: 'admin/notification-templates',
    notificationTemplate: (id: string | number) => `admin/notification-templates/${id}`,
  },
  // --- Notifications ---
  notifications: {
    list: 'notifications',
    create: 'notifications',
    markRead: (id: string) => `notifications/${id}/read`,
  },
  // --- Documents ---
  documents: {
    upload: 'documents/upload',
    byRequest: 'documents/request',
    byId: (id: string) => `documents/${id}`,
    remove: (id: string) => `documents/${id}`,
    download: (id: string) => `documents/${id}/download`,
    verify: (id: string) => `documents/${id}/verify`,
    byProvider: 'documents',
  },
  // --- Tracking ---
  tracking: {
    dossier: (dossierId: string) => `tracking/${dossierId}`,
    stages: (dossierId: string) => `tracking/${dossierId}/stages`,
    stage: (dossierId: string, stageId: string) =>
      `tracking/${dossierId}/stages/${stageId}`,
    history: (dossierId: string) => `tracking/${dossierId}/history`,
  },
  // --- Dashboard ---
  dashboard: {
    client: 'dashboard/client',
  },
  // --- Reference data (public) ---
  reference: {
    statuses: 'reference/statuses',
    clientTypes: 'reference/client-types',
    providerTypes: 'reference/provider-types',
    verificationStatuses: 'reference/verification-statuses',
    kinds: 'reference/kinds',
    updateModes: 'reference/update-modes',
    regions: 'reference/regions',
    locations: 'reference/locations',
    serviceTypes: 'reference/service-types',
    documentTypes: 'reference/document-types',
    inclusionItems: 'reference/inclusion-items',
    stageTemplates: 'reference/stage-templates',
    exchangeRates: 'reference/exchange-rates',
    notificationTemplates: 'reference/notification-templates',
  },
  // --- WhatsApp ---
  whatsapp: {
    contact: 'whatsapp/contact',
  },
  // --- Health ---
  health: {
    check: 'health',
  },
} as const;
