export type Role = 'client' | 'transitaire';
export type AccountStatus = 'active' | 'suspended';
/** Cahier §7.2.2 : 5 états de vérification d'un compte professionnel. */
export type Verification = 'pending' | 'incomplete' | 'approved' | 'rejected' | 'suspended';
export type StepStatus = 'todo' | 'doing' | 'done';
export type RequestState = 'awaiting' | 'hasOffers' | 'inProgress' | 'completed';
export type OfferState = 'pending' | 'selected' | 'rejected' | 'expired';

export interface DocFile {
  type: string;
  name: string;
  size: number;
  uploadedAt: string;
}

export interface ProInfo {
  company: string;
  services: string[];
  zones: string[];
  operations: ('import' | 'export')[];
  docs: DocFile[];
  verification: Verification;
  reason: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
}

export interface UserRec {
  id: string;
  role: Role;
  name: string;
  phone: string;
  email: string;
  createdAt: string;
  status: AccountStatus;
  statusReason: string | null;
  pro?: ProInfo;
}

export interface Step {
  id: number;
  status: StepStatus;
  date: string | null;
  note: string;
  result: 'provisoire' | 'rejete' | null;
}

export interface PaymentRec {
  method: 'konnect' | 'local';
  ref: string;
  amount: number;
  paidAt: string;
  confirmedBy?: string;
}

export interface RequestRec {
  id: string;
  ref: string;
  clientId: string;
  originCountry: 'china' | 'tunisia';
  originPlace: string;
  destination: string;
  zone: string;
  description: string;
  quantity: number;
  unit: string;
  value: number;
  currency: string;
  createdAt: string;
  selectedOfferId: string | null;
  steps: Step[];
  payment: PaymentRec | null;
  doc: { name: string; size: number } | null;
}

export interface FeeLine {
  label: string;
  amount: number;
}

export interface OfferRec {
  id: string;
  requestId: string;
  proId: string;
  price: number;
  days: number;
  fees: FeeLine[];
  included: string[];
  excluded: string[];
  notes: string;
  createdAt: string;
  expiresAt: string;
}

export interface AuditEntry {
  id: string;
  at: string;
  adminName: string;
  action: string;
  targetType: 'utilisateur' | 'transitaire' | 'demande' | 'réglage';
  targetLabel: string;
  reason?: string;
}

export interface CatalogItem {
  id: string;
  label: string;
  active: boolean;
}
export interface DocType extends CatalogItem {
  required: boolean;
  locked?: boolean;
}
export interface FormField {
  id: string;
  form: 'Demande client' | 'Inscription transitaire' | 'Offre';
  label: string;
  required: boolean;
  locked?: boolean;
}
export interface NotifTemplate {
  id: string;
  label: string;
  enabled: boolean;
}

export interface Settings {
  fee: { mode: 'fixed' | 'percent'; fixedTnd: number; percent: number; minTnd: number };
  /** Cahier §7.1.3 : 24 h, fixé par le système (non modifiable). */
  offerValidityHours: 24;
  whatsapp: { number: string; message: string; openHour: number; closeHour: number; offHoursMessage: string };
  services: CatalogItem[];
  zones: CatalogItem[];
  docTypes: DocType[];
  formFields: FormField[];
  rules: { requireAllDocs: boolean; notifyOnDecision: boolean; allowResubmitAfterReject: boolean };
  notifications: NotifTemplate[];
}

export interface DB {
  users: UserRec[];
  requests: RequestRec[];
  offers: OfferRec[];
  audit: AuditEntry[];
  settings: Settings;
}

export interface AdminSession {
  id: string;
  name: string;
  email: string;
}
