import type { AppNotification, FeePayment, Offer, PublicUser, Settings, TransitRequest } from '../types';
import type { DeletionAuthorization, DeletionChallenge } from './accountDeletion';

export interface RegisterInput {
  role: 'client' | 'transitaire' | 'transporteur';
  /** Maps to users.first_name (RegisterClientDto/RegisterProviderDto). */
  firstName: string;
  /** Maps to users.last_name — required non-empty by the backend DTOs. */
  lastName: string;
  phone: string;
  email: string;
  password: string;
  /** Maps to the backend `preferredLanguage` DTO field ('fr' | 'ar' | 'en'). */
  preferredLanguage?: 'fr' | 'ar' | 'en';
  /** Code reçu par e-mail (requestRegisterCode). */
  emailCode: string;
}
export interface ProProfileInput {
  company: string;
  operations: ('import' | 'export')[];
  zones: string[];
  services: string[];
  patente: import('../types').DocMeta | null;
  registreCommerce: import('../types').DocMeta | null;
}
export interface RequestInput {
  originCountry: 'china' | 'tunisia';
  originPlace: string;
  destination: string;
  description: string;
  quantity: number;
  unit: import('../types').Unit;
  value: number;
  currency: import('../types').Currency;
  doc: import('../types').DocMeta | null;
  invoiceNumber: string;
  supplierName: string;
  invoiceDate: string;
}
export interface OfferInput {
  price: number;
  fees: import('../types').FeeLine[];
  days: number;
  included: string[];
  excluded: string[];
  notes: string;
  phone: string;
  email: string;
  extraDoc: import('../types').DocMeta | null;
}
export interface StepInput {
  status: import('../types').StepStatus;
  note: string;
  result: import('../types').StepResult | null;
}
export interface ProfileUpdateInput {
  firstName?: string;
  lastName?: string;
  /** Alternative: backend splits a full name into first/last. */
  fullName?: string;
  /** users.locale alias accepted by PATCH /users/me. */
  preferredLanguage?: string;
  /** users.date_of_birth — 'YYYY-MM-DD', must not be a future date. Never send null (backend treats it as epoch). */
  dateOfBirth?: string;
}
export interface CreateFeePaymentResult {
  paymentId: string;
  amount: number;
  redirectUrl: string;
  /** Already collected (e.g. the app was closed before the confirmation). */
  paid?: boolean;
}
export interface ProData {
  available: TransitRequest[];
  offers: Offer[];
  requests: TransitRequest[];
}

export interface ApiClient {
  /** Session restored from the device only (no network): the cached profile
   *  when a token exists, and the last known public settings. */
  getCachedSession(): Promise<{ user: PublicUser | null; settings: Settings; hasToken: boolean }>;
  /**
   * `opts.user`: a freshly-authenticated PublicUser (e.g. the one resolved
   * by login/register). When provided, the redundant GET /users/me round
   * trip is skipped and only the public settings are fetched.
   */
  getSession(opts?: { user?: PublicUser | null }): Promise<{ user: PublicUser | null; settings: Settings }>;
  /** Envoie le code d'inscription ; refuse un e-mail ou un téléphone déjà pris. */
  requestRegisterCode(input: Pick<RegisterInput, 'email' | 'phone' | 'preferredLanguage'>): Promise<void>;
  register(input: RegisterInput): Promise<PublicUser>;
  login(identifier: string, password: string): Promise<PublicUser>;
  googleLogin(input: import("./realApi").GoogleLoginInput): Promise<PublicUser | import("./realApi").GoogleProfile>;
  logout(): Promise<void>;
  forgotPassword(email: string): Promise<{ challengeId: string }>;
  verifyResetOtp(email: string, otp: string, challengeId: string): Promise<{ resetToken: string }>;
  resetPassword(email: string, resetToken: string, newPassword: string): Promise<void>;
  resendResetOtp(email: string): Promise<{ challengeId: string }>;
  submitProProfile(userId: string, input: ProProfileInput): Promise<PublicUser>;
  updateProfile(input: ProfileUpdateInput): Promise<PublicUser>;
  /**
   * Account deletion — real /auth/account-deletion/* endpoints (JWT-gated,
   * user id resolved server-side). OTP → single-use deletionToken → confirm.
   */
  requestAccountDeletionOtp(): Promise<DeletionChallenge>;
  verifyAccountDeletionOtp(challengeId: string, otp: string): Promise<DeletionAuthorization>;
  confirmAccountDeletion(deletionToken: string): Promise<{ success: boolean; message: string }>;
  createRequest(clientId: string, input: RequestInput): Promise<TransitRequest>;
  getTransit(transitId: string): Promise<TransitRequest>;
  listClientRequests(clientId: string): Promise<{ requests: TransitRequest[]; offers: Offer[] }>;
  chooseOffer(clientId: string, offerId: string): Promise<TransitRequest>;
  createFeePayment(clientId: string, requestId: string): Promise<CreateFeePaymentResult>;
  getPaymentStatus?(paymentId: string): Promise<{ status: string; amount?: number; referenceNumber?: string }>;
  confirmFeePayment(paymentId: string): Promise<TransitRequest>;
  listProData(proId: string): Promise<ProData>;
  createOffer(proId: string, requestId: string, input: OfferInput): Promise<Offer>;
  updateStep(proId: string, requestId: string, stepId: number, input: StepInput): Promise<TransitRequest>;
  listNotifications(userId: string): Promise<AppNotification[]>;
  markNotificationsRead(userId: string): Promise<void>;
  devSetVerification(userId: string, status: 'approved' | 'incomplete' | 'rejected' | 'suspended'): Promise<PublicUser>;
  devGenerateOffers(requestId: string): Promise<void>;
  devReset(): Promise<void>;
}
