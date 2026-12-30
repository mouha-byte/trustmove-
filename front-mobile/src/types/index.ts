export type Role = 'client' | 'transitaire' | 'transporteur';
export type Lang = 'fr' | 'ar' | 'en';
export type ThemeMode = 'light' | 'dark' | 'auto';

/** Cahier §7.2.2 : 5 états de vérification du compte professionnel. */
export type VerificationStatus = 'pending' | 'incomplete' | 'approved' | 'rejected' | 'suspended';

export type Operation = 'import' | 'export';
/** Zone d'origine ('rades'…) ou code d'un lieu ajouté dans l'admin. */
export type ZoneId = string;
export type StepStatus = 'todo' | 'doing' | 'done';
export type StepResult = 'provisoire' | 'rejete';
export type Currency = 'USD' | 'EUR' | 'CNY' | 'TND';
export type Unit = 'units' | 'packages' | 'pallets' | 'containers' | 'kg';

export interface DocMeta {
  name: string;
  size: number | null;
  mimeType: string | null;
  id?: string;
  status?: 'pending' | 'approved' | 'rejected' | 'expired';
  /** Local file kept for deferred upload (e.g. request doc uploaded after the request exists). */
  localFile?: { uri: string; name: string; mimeType?: string | null; size?: number | null };
}

export interface ProProfile {
  company: string;
  operations: Operation[];
  zones: ZoneId[];
  services: string[];
  patente: DocMeta | null;
  registreCommerce: DocMeta | null;
  status: VerificationStatus;
  reason: string | null;
  reasonKey?: string;
  decidedAt: string | null;
  /** Raw provider documents returned by the API (id + file name only; the
   *  backend does not expose a per-document type code or verification status). */
  documents?: { id: string; name: string; typeId?: string }[];
}

/** Raw client profile payload returned by GET/PATCH /api/users/me. The name
 *  may live under either snake_case or camelCase keys depending on the
 *  endpoint/version; all variants are optional. */
export interface ClientProfileInfo {
  full_name?: string | null;
  fullName?: string | null;
  first_name?: string | null;
  firstName?: string | null;
  last_name?: string | null;
  lastName?: string | null;
}

export interface User {
  id: string;
  role: Role;
  name: string;
  firstName: string | null;
  lastName: string | null;
  /** Normalized display name resolved by the backend (GET/PATCH /users/me). */
  fullName?: string | null;
  clientProfile?: ClientProfileInfo | null;
  /** Raw provider profile payload returned alongside providerProfile on /users/me. */
  providerProfile?: Record<string, unknown> | null;
  /** Account status returned by the API (e.g. ACTIVE). */
  status?: string | null;
  /** Normalized alias of users.locale returned by the API. */
  preferredLanguage?: string | null;
  roles?: string[];
  permissions?: string[];
  phone: string;
  email: string;
  avatarUrl?: string | null;
  /** users.date_of_birth — 'YYYY-MM-DD' when set (PATCH /users/me accepts dateOfBirth). */
  dateOfBirth?: string | null;
  password: string;
  createdAt: string;
  /** users.email_verified_at as returned by auth endpoints (SafeUser). /users/me
   *  does not expose it, so this stays undefined for profile fetches. */
  emailVerifiedAt?: string | null;
  pro?: ProProfile;
  // snake_case fields kept for backward compatibility with older payloads.
  first_name?: string | null;
  last_name?: string | null;
  avatar_url?: string | null;
  full_name?: string | null;
  date_of_birth?: string | null;
}

export type PublicUser = Omit<User, 'password'>;

export interface RequestStep {
  id: number;
  status: StepStatus;
  date: string | null;
  note: string;
  result: StepResult | null;
}

export interface ClientContact {
  name: string;
  phone: string;
  email: string;
}

export interface TransitRequest {
  id: string;
  ref: string;
  clientId: string;
  clientContact?: ClientContact;
  originCountry: 'china' | 'tunisia';
  originPlace: string;
  destination: string;
  description: string;
  quantity: number;
  unit: Unit;
  value: number;
  currency: Currency;
  doc: DocMeta | null;
  invoiceNumber: string;
  supplierName: string;
  invoiceDate: string;
  createdAt: string;
  selectedOfferId: string | null;
  steps: RequestStep[];
  paid: boolean;
  payRef: string | null;
  /** TrustMove fee computed by the backend: the amount really charged. */
  feeAmount?: number | null;
}

export interface FeeLine {
  label: string;
  labelKey?: string;
  amount: number;
}

export interface Offer {
  id: string;
  requestId: string;
  proId: string;
  proName: string;
  proVerified?: boolean;
  proPhone: string;
  proEmail: string;
  price: number;
  fees: FeeLine[];
  days: number;
  included: string[];
  excluded: string[];
  notes: string;
  notesKey?: string;
  extraDoc: DocMeta | null;
  createdAt: string;
  /** createdAt + 24 h, fixé par le système (le transitaire ne peut pas le modifier). */
  expiresAt: string;
}

export type OfferState = 'pending' | 'selected' | 'rejected' | 'expired';
export type RequestState = 'awaiting' | 'hasOffers' | 'inProgress' | 'completed';

export interface AppNotification {
  id: string;
  userId: string;
  /** Clés i18n : la notification est traduite à l'affichage (changement de langue possible). */
  titleKey: string;
  bodyKey: string;
  params?: Record<string, string | number>;
  createdAt: string;
  read: boolean;
}

export interface Settings {
  fee: FeeSettings;
  offerValidityHours: number;
  whatsappNumber: string;
  whatsappOpenHour: number;
  whatsappCloseHour: number;
}

export interface FeeSettings {
  mode: 'fixed' | 'percentage';
  fixedTnd: number;
  percent: number;
  minTnd: number;
}

export interface FeePayment {
  paymentId: string;
  clientId: string;
  requestId: string;
  amount: number;
  redirectUrl: string;
  createdAt: string;
  status: 'pending' | 'confirmed';
}
