/**
 * Shared API response types.
 *
 * The NestJS backend wraps every successful response with the TransformInterceptor:
 *   { success: true; data: T; message?: string; timestamp: string }
 * and errors through the GlobalExceptionFilter:
 *   { success: false; statusCode: number; timestamp: string; path: string; message: string | object }
 */

export interface ApiEnvelope<T = unknown> {
  success: boolean;
  data: T;
  message?: string;
  timestamp: string;
}

export interface ApiErrorBody {
  success: false;
  statusCode: number;
  timestamp: string;
  path: string;
  message: string | Record<string, unknown> | string[];
}

export interface PaginatedResponse<T> {
  data: T[];
  count: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

/** Backend roles as defined in the database schema and JWT payload. */
export type UserRole = 'CLIENT' | 'TRANSITAIRE' | 'SUPER_ADMIN' | 'RESPONSABLE_OPERATIONS' | 'TRANSPORTEUR';

/** Backend account statuses. */
export type AccountStatus = 'ACTIVE' | 'PENDING_VERIFICATION' | 'SUSPENDED' | 'DISABLED';

export interface AuthUser {
  id: string;
  email: string;
  phone: string | null;
  firstName: string;
  lastName: string;
  fullName: string;
  role: string;
  roles: string[];
  status: AccountStatus;
  isActive: boolean;
  preferredLanguage: string;
  lastLoginAt: string | null;
  emailVerifiedAt: string | null;
  phoneVerifiedAt: string | null;
  /** Present when the backend profile payload includes them (camelCase). */
  avatarUrl?: string | null;
  dateOfBirth?: string | null;
  /** Raw snake_case columns also pass through on /users/me responses. */
  avatar_url?: string | null;
  date_of_birth?: string | null;
}

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: AuthUser;
}

export interface LoginCredentials {
  identifier: string; // email or phone
  password: string;
}

export interface RegisterClientInput {
  email: string;
  phone: string;
  password: string;
  firstName: string;
  lastName: string;
  preferredLanguage?: 'fr' | 'ar' | 'en';
  companyName?: string;
}

export interface RegisterProviderInput {
  email: string;
  phone: string;
  password: string;
  firstName: string;
  lastName: string;
  preferredLanguage: 'fr' | 'ar' | 'en';
  providerType: 'TRANSITAIRE';
  businessName?: string;
  registrationNumber?: string;
  patenteNumber?: string;
  address?: string;
  services: string[];
  zones: string[];
}

export interface ForgotPasswordInput {
  email: string;
}

export interface VerifyResetOtpInput {
  email: string;
  challengeId: string;
  otp: string;
}

export interface ResendResetOtpInput {
  email: string;
}

export interface ResetPasswordInput {
  email: string;
  resetToken: string;
  newPassword: string;
  confirmPassword: string;
}

export interface LogoutInput {
  refreshToken: string;
}

/**
 * PATCH /users/me payload — strict allowlist matching the backend contract.
 * firstName/lastName are only honored for CLIENT accounts; email/phone are
 * rejected by the backend (dedicated OTP workflow required) and must never
 * be sent here. date_of_birth/avatar_url are not updatable via this endpoint.
 */
export interface UpdateMeInput {
  firstName?: string;
  lastName?: string;
  fullName?: string;
  preferredLanguage?: 'fr' | 'ar' | 'en';
}

export interface UpdateProviderProfileInput {
  company?: string;
  operations?: ('import' | 'export')[];
  zones?: string[];
  services?: string[];
}

export interface CreateTransitInput {
  origin: string;
  destination: string;
  portAirport: string;
  commercialValue: number;
  currency?: string;
  invoiceValue?: number;
  goodsType: string;
  notes?: string;
  goodsDescription?: string;
  goodsQuantity?: number;
  goodsUnit?: string;
  invoiceNumber?: string;
  originAddress?: string;
  destinationAddress?: string;
  originLocationId?: number;
  destinationLocationId?: number;
  originPlaceId?: string;
  destinationPlaceId?: string;
}

export interface UpdateTransitStepInput {
  step: 'CREATED' | 'DOCUMENTS_SUBMITTED' | 'DOCUMENTS_VERIFIED' | 'VISIT_SCHEDULED' | 'VISIT_COMPLETED' | 'ADMISSIBLE_CONFORME' | 'DUTIES_CALCULATED' | 'PAYMENT_PENDING' | 'PAYMENT_COMPLETED' | 'RELEASED' | 'CLOSED';
  notes?: string;
}

export interface CreateOfferInput {
  requestType: 'TRANSIT';
  requestId: string;
  amount: number;
  currency?: string;
  serviceDurationDays?: number;
  fees?: { label: string; amount: number; currency?: string }[];
  inclusions?: { inclusionItemId?: string; label: string; included?: boolean }[];
  notes?: string;
}

export interface SelectOfferInput {
  offerId: string;
}

export interface CreatePaymentInput {
  requestType: 'TRANSIT';
  requestId: string;
  offerId: string;
  amount: number;
  currency?: string;
  type: 'ONLINE' | 'LOCAL';
  idempotencyKey?: string;
  notes?: string;
}

export interface CancelPaymentInput {
  reason?: string;
}

export interface ConfirmLocalPaymentInput {
  status: 'COMPLETED' | 'CANCELLED' | 'FAILED';
  notes?: string;
}

export interface UpdateSettingInput {
  key: string;
  value: string;
  description?: string;
}

export interface DecideProviderVerificationInput {
  userId: string;
  status: 'APPROVED' | 'REJECTED' | 'PENDING';
  reason?: string;
  /** SUPER_ADMIN-only exceptional approval justification (bypasses the document gate server-side). */
  overrideReason?: string;
}

export interface ValidateDocumentInput {
  userId: string;
  documentType: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'DISABLED';
  notes?: string;
}

export interface CreateNotificationInput {
  userId: string;
  title: string;
  content: string;
}

export interface DocumentCategoryInput {
  /** Any document_types.code configured backend-side (snake_case). */
  category: string;
  requestType?: 'TRANSIT';
  requestId?: string;
  offerId?: string;
}

export interface DocumentResponse {
  id: string;
  /** Backend row id when it differs from `id`. */
  documentId?: string;
  /** FK to document_types when the backend exposes it. */
  documentTypeId?: number | null;
  originalName: string;
  mimeType: string;
  size: number;
  /** Canonical lowercase snake_case category (see normalizeDocumentCategory). */
  category: string;
  url: string;
  requestType: string;
  requestId: string;
  isValid: boolean;
  /** Review status when the backend provides one: pending | approved | rejected | expired. */
  status?: string | null;
  /** Alternate status field names some backend DTOs emit. */
  verificationStatus?: string | null;
  verification_status?: string | null;
  createdAt: string;
  /** Optional fields — present only when the backend DTO provides them. */
  updatedAt?: string | null;
  uploadedAt?: string | null;
  expiresAt?: string | null;
  rejectionReason?: string | null;
  filePath?: string | null;
  downloadUrl?: string | null;
  /** Version markers emitted by the backend document mapper (provider_documents). */
  isLatestVersion?: boolean | null;
  versionNumber?: number | null;
  superseded?: boolean | null;
  reviewedAt?: string | null;
  reviewedBy?: string | null;
  providerProfileId?: string | null;
}

export interface Notification {
  id: string;
  userId: string;
  title: string;
  content: string;
  isRead: boolean;
  createdAt: string;
}

export interface Offer {
  id: string;
  requestType: string;
  requestId: string;
  providerId: string;
  amount: number;
  currency: string;
  status: string;
  validUntil: string;
  selectedAt: string | null;
  notes: string | null;
  createdAt: string;
  fees: unknown[];
  inclusions: unknown[];
}

export interface TransitStepRecord {
  id: number;
  status: 'todo' | 'doing' | 'done';
  date: string | null;
  note: string;
  result: 'provisoire' | 'rejete' | null;
}

export interface TransitPayment {
  status: 'succeeded' | 'pending' | 'processing' | 'none' | null;
  reference: string | null;
  amount: number | null;
  currency?: string;
}

export interface TransitClientContact {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
}

/**
 * Raw execution_stages row as returned by GET /transits/:id (and the
 * execution-dossiers endpoints). `id` is an internal UUID — never render it.
 * The backend resolves `title`/`templateName` from
 * execution_stage_templates.name_i18n (localized to the caller's locale).
 */
export interface ExecutionStageRecord {
  id: string;
  execution_file_id?: string | null;
  template_id?: number | null;
  sequence_number?: number | null;
  stageNumber?: number | null;
  code?: string | null;
  status?: string | null;
  title?: string | null;
  templateName?: unknown;
  update_mode?: string | null;
  outcome?: string | null;
  notes?: string | null;
  exception_description?: string | null;
  isPaymentStage?: boolean;
  allowsOutcome?: boolean;
  started_at?: string | null;
  completed_at?: string | null;
  last_updated_at?: string | null;
  created_at?: string | null;
  execution_stage_templates?: {
    name_i18n?: unknown;
    is_payment_stage?: boolean;
    allows_outcome?: boolean;
  } | null;
}

export interface TransitDossier {
  id: string | null;
  reference_number?: string | null;
  request_id?: string | null;
  selected_offer_id?: string | null;
  provider_profile_id?: string | null;
  providerName?: string | null;
  execution_type?: string | null;
  status?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  created_at?: string | null;
  stages: ExecutionStageRecord[];
}

/** Selected offer summary embedded in GET /transits/:id by the backend. */
export interface TransitSelectedOffer {
  id: string;
  status?: string | null;
  total_price?: number | null;
  totalPrice?: number | null;
  currency?: string | null;
  service_duration_days?: number | null;
  submitted_at?: string | null;
  submittedAt?: string | null;
  selected_at?: string | null;
  selectedAt?: string | null;
  expires_at?: string | null;
  created_at?: string | null;
  createdAt?: string | null;
  provider_profile_id?: string | null;
  providerName?: string | null;
}

export interface TransitOffer {
  id: string;
  request_id?: string | null;
  requestId?: string | null;
  provider_profile_id?: string | null;
  providerName?: string | null;
  total_price?: number | null;
  totalPrice?: number | null;
  currency?: string | null;
  status?: string | null;
  submitted_at?: string | null;
  submittedAt?: string | null;
  selected_at?: string | null;
  expires_at?: string | null;
  service_duration_days?: number | null;
  created_at?: string | null;
  createdAt?: string | null;
}

/** Row returned by GET /transits/:id/eligible-providers. */
export interface EligibleProvider {
  id: string;
  providerProfileId?: string | null;
  email?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  businessName?: string | null;
  verificationStatus?: string | null;
  zones?: string[] | null;
}

export interface Transit {
  id: string;
  reference_number: string | null;
  ref: string | null;
  client_id: string | null;
  request_type: string | null;
  status: string | null;
  origin_country: string | null;
  destination_country: string | null;
  origin_address: string | null;
  destination_address: string | null;
  origin_location_id: number | null;
  destination_location_id: number | null;
  origin_location_code: string | null;
  destination_location_code: string | null;
  goods_category: string | null;
  goods_description: string | null;
  goods_quantity: number | null;
  goods_unit: string | null;
  commercial_value: number | null;
  currency: string | null;
  invoice_number: string | null;
  special_requirements: string | null;
  selected_offer_id: string | null;
  selectedOfferId: string | null;
  created_at: string | null;
  updated_at: string | null;
  deleted_at: string | null;
  metadata: Record<string, unknown> | null;
  step: string | null;
  dossier: TransitDossier | null;
  selectedOffer?: TransitSelectedOffer | null;
  payments: unknown[];
  payment: TransitPayment | null;
  client: TransitClientContact | null;
  offers?: TransitOffer[] | null;
  steps?: TransitStepRecord[] | null;
  documents?: unknown[] | null;
}

export interface DashboardStats {
  totalRequests: number;
  newRequests: number;
  waitingForOffers: number;
  withOffers: number;
  selectedOffers: number;
  inExecution: number;
  completedRequests: number;
  currentStage: number;
  totalStages: number;
  unreadNotifications: number;
  recentActivity: unknown[];
  relatedDocuments: unknown[];
  serverTimestamp: string;
}

export interface BackendError extends Error {
  statusCode?: number;
  path?: string;
  isApiError: boolean;
}
