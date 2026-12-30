import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Lang,
  Offer, PublicUser, Settings, TransitRequest, VerificationStatus,
} from '../types';
import type {
  ApiClient, CreateFeePaymentResult, OfferInput, ProProfileInput, ProfileUpdateInput,
  RegisterInput, RequestInput, StepInput,
} from './client';
import {
  ApiError, apiGet, apiPatch, apiPost, apiPostForm, apiDelete, cacheUser, clearTokens,
  getAccessToken, getCachedUser, getRefreshToken, setTokens, refreshSession, API_BASE_URL,
} from './http';
import { DEFAULT_SETTINGS } from '../config/features';
import { RESULT_STEP, STEP_COUNT } from '../data/options';
import { firstText, resolveClientName } from '../utils/user';
import {
  requestAccountDeletionOtp as requestDeletionOtp,
  verifyAccountDeletionOtp as verifyDeletionOtp,
  confirmAccountDeletion as confirmDeletion,
} from './accountDeletion';

// ── Caching ────────────────────────────────────────────────────────────────

interface CacheEntry<T> {
  data: T;
  timestamp: number;
  ttl: number;
}

const cache = new Map<string, CacheEntry<any>>();
const CACHE_TTL = {
  locations: 5 * 60 * 1000,      // 5 minutes
  settings: 10 * 60 * 1000,      // 10 minutes
  reference: 30 * 60 * 1000,     // 30 minutes
} as const;

function getCached<T>(key: string): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > entry.ttl) {
    cache.delete(key);
    return null;
  }
  return entry.data as T;
}

function setCache<T>(key: string, data: T, ttl: number): void {
  cache.set(key, { data, timestamp: Date.now(), ttl });
}

function invalidateCache(pattern: string): void {
  for (const key of cache.keys()) {
    if (key.startsWith(pattern)) cache.delete(key);
  }
}

// Request deduplication
const inflightRequests = new Map<string, Promise<any>>();

async function dedupedRequest<T>(key: string, fn: () => Promise<T>): Promise<T> {
  if (inflightRequests.has(key)) {
    return inflightRequests.get(key)! as Promise<T>;
  }
  const promise = fn().finally(() => inflightRequests.delete(key));
  inflightRequests.set(key, promise);
  return promise;
}

// ── helpers ────────────────────────────────────────────────────────────────

let currentUser: PublicUser | null = null;

const lower = (s?: string | null) => (s ?? '').toLowerCase();

/**
 * provider_profiles.verification_status is a free-form varchar on the
 * backend: the verification_statuses lookup only defines PENDING/APPROVED/
 * REJECTED, but drifted rows have been observed carrying account-status
 * vocabulary (ACTIVE, INACTIVE, SUSPENDED, DISABLED,
 * PENDING_VERIFICATION). Map every known spelling onto the app's five
 * VerificationStatus states; unknown/missing values stay 'pending' so a
 * genuinely unreviewed profile is never shown as approved.
 */
function mapVerificationStatus(raw: unknown): VerificationStatus {
  const vs = lower(typeof raw === 'string' ? raw : null);
  switch (vs) {
    case 'approved':
    case 'active':
      return 'approved';
    case 'rejected':
      return 'rejected';
    case 'suspended':
    case 'disabled':
    case 'inactive':
      return 'suspended';
    case 'incomplete':
      return 'incomplete';
    case 'pending':
    case 'pending_verification':
    default:
      return 'pending';
  }
}

export function mapUser(u: any, providerProfile?: any): PublicUser {
  const roleName = lower(u?.role);
  const role: PublicUser['role'] =
    roleName === 'transitaire' ? 'transitaire' :
    roleName === 'transporteur' ? 'transporteur' : 'client';
  const isProvider = role !== 'client';

  // Backend contract: normalized camelCase fields are primary; snake_case
  // variants are kept only as fallbacks for older payloads.
  const fullName = firstText(u?.fullName, u?.full_name, u?.clientProfile?.full_name, u?.clientProfile?.fullName);
  const avatarUrl = firstText(u?.avatarUrl, u?.avatar_url, u?.avatar);
  const preferredLanguage = firstText(u?.preferredLanguage, u?.preferred_language, u?.locale);

  // Client names live on client_profiles.full_name — the users table has
  // first_name/last_name columns but they are never written, so the API
  // returns no split names for CLIENTs. Derive them from the resolved
  // display name when absent (deduped single-token names stay first-only).
  let firstName = firstText(u?.firstName, u?.first_name, u?.clientProfile?.first_name, u?.clientProfile?.firstName);
  let lastName = firstText(u?.lastName, u?.last_name, u?.clientProfile?.last_name, u?.clientProfile?.lastName);
  if (role === 'client' && (!firstName || !lastName) && fullName) {
    const parts = fullName.trim().split(/\s+/).filter(Boolean);
    const allSame = parts.length > 1 && parts.every((p) => p === parts[0]);
    if (!firstName && parts[0]) firstName = parts[0] ?? null;
    if (!lastName && parts.length > 1 && !allSame) lastName = parts.slice(1).join(' ');
  }

  // Display name: providers keep their business identity; clients use the
  // resolved personal name (fullName → first+last → never the email).
  let name: string;
  if (isProvider) {
    const company = providerProfile?.trade_name ?? providerProfile?.legal_name ?? providerProfile?.company ?? '';
    name = company || fullName || '';
  } else {
    name = resolveClientName({ fullName, firstName, lastName });
  }

  const user: PublicUser = {
    id: u?.id,
    role,
    name,
    firstName,
    lastName,
    fullName,
    clientProfile: u?.clientProfile ?? u?.client_profile ?? null,
    providerProfile: u?.providerProfile ?? u?.provider_profile ?? providerProfile ?? null,
    status: u?.status ?? null,
    preferredLanguage,
    roles: Array.isArray(u?.roles) ? u.roles : undefined,
    permissions: Array.isArray(u?.permissions) ? u.permissions : undefined,
    phone: u?.phone ?? '',
    email: u?.email ?? '',
    avatarUrl,
    dateOfBirth: firstText(u?.dateOfBirth, u?.date_of_birth) ?? null,
    emailVerifiedAt: u?.emailVerifiedAt ?? u?.email_verified_at ?? undefined,
    createdAt: u?.created_at ?? u?.createdAt ?? new Date().toISOString(),
  };

  if (isProvider && providerProfile) {
    const status = mapVerificationStatus(
      providerProfile.verification_status ?? providerProfile.status,
    );
    user.pro = {
      company: providerProfile.trade_name ?? providerProfile.legal_name ?? '',
      operations: providerProfile.operations ?? [],
      zones: providerProfile.zones ?? [],
      services: providerProfile.services ?? [],
      patente: null,
      registreCommerce: null,
      status,
      reason: providerProfile.verification_reason ?? null,
      decidedAt: providerProfile.decided_at ?? null,
    };
    const docs = providerProfile.documents ?? [];
    const docLabel = (d: any) => d.document_type ?? d.type ?? d.document_type_code ?? d.file_name ?? d.name ?? '';
    const patente = docs.find((d: any) => /patente/i.test(docLabel(d)));
    const registre = docs.find((d: any) => /registre|rc\b|commercial/i.test(docLabel(d)));
    const toMeta = (d: any) => d ? { name: d.original_name ?? d.file_name ?? d.name ?? 'document', size: d.file_size ?? d.size ?? null, mimeType: d.mime_type ?? d.content_type ?? null, id: d.id } : null;
    user.pro.patente = toMeta(patente);
    user.pro.registreCommerce = toMeta(registre);
    user.pro.documents = docs.map((d: any) => ({
      id: d.id,
      name: d.file_name ?? d.original_name ?? d.name ?? 'document',
      typeId: d.document_type_id ?? d.document_type ?? undefined,
    }));
  }
  return user;
}

export interface GoogleLoginInput {
  idToken: string;
  role?: 'CLIENT' | 'TRANSITAIRE';
  phone?: string;
  firstName?: string;
  lastName?: string;
  preferredLanguage?: Lang;
}
export interface GoogleProfile { needsProfile: true; email: string; firstName: string; lastName: string }

async function fetchMe(): Promise<PublicUser> {
  const me = await apiGet<any>('/users/me');
  const user = mapUser(me, me?.providerProfile ?? me?.provider_profile);
  currentUser = user;
  await cacheUser(user);
  return user;
}

// ── transit mapping ────────────────────────────────────────────────────────

const PLACE_TO_LOCATION: Record<string, string> = {
  portRades: 'port_rades', portSousse: 'port_sousse', portSfax: 'port_sfax',
  airportCarthage: 'airport_tunis', airportMonastir: 'port_monastir',
  zoneSousse: 'city_sousse', zoneSfax: 'city_sfax',
};

const LOCATION_CODE_TO_PLACE: Record<string, string> = {
  port_rades: 'portRades', port_sousse: 'portSousse', port_sfax: 'portSfax',
  airport_tunis: 'airportCarthage', port_monastir: 'airportMonastir',
  city_sousse: 'zoneSousse', city_sfax: 'zoneSfax',
};

function emptySteps(): TransitRequest['steps'] {
  return Array.from({ length: STEP_COUNT }, (_, i) => ({
    id: i + 1, status: 'todo' as const, date: null, note: '', result: null,
  }));
}

function mapSteps(stages?: any[]): TransitRequest['steps'] {
  if (!stages?.length) return emptySteps();
  const sorted = stages.filter((s) => (s.sequence_number ?? s.stageNumber ?? 0) <= STEP_COUNT).sort((a, b) => (a.sequence_number ?? a.stageNumber ?? 0) - (b.sequence_number ?? b.stageNumber ?? 0));
  const map: Record<string, TransitRequest['steps'][number]['status']> = {
    not_started: 'todo', pending: 'todo', in_progress: 'doing', completed: 'done', done: 'done',
  };
  const resultMap: Record<string, 'provisoire' | 'rejete'> = {
    provisional: 'provisoire', provisoire: 'provisoire', rejected: 'rejete', rejete: 'rejete',
  };
  return sorted.map((s) => ({
    id: s.sequence_number ?? s.stageNumber ?? 0,
    status: map[lower(s.status)] ?? 'todo',
    date: s.last_updated_at ?? s.completed_at ?? s.started_at ?? null,
    note: s.notes ?? s.note ?? '',
    result: s.outcome ? (resultMap[lower(s.outcome)] ?? null) : null,
  }));
}

function mapTransit(t: any): TransitRequest {
  const meta = t?.metadata ?? {};
  const originCountry = lower(t?.origin_country) === 'tn' ? 'tunisia' : 'china';
  const destCode = t?.destination_location_code ?? null;
  const destination =
    meta.destination_place_id ??
    (destCode ? LOCATION_CODE_TO_PLACE[destCode] : undefined) ??
    t?.destination_address ?? '';
  const pay = t?.payment ?? (Array.isArray(t?.payments) ? t.payments.find((p: any) => p.status === 'succeeded') ?? t.payments[0] : null);
  const paid = pay?.status === 'succeeded' || pay?.status === 'completed' || pay?.paid_at != null;
  // `documents` is only returned by GET /transits/:id (list omits it). Map the
  // first entry using verified request_documents columns (file_name/size/mime).
  const docRow = Array.isArray(t?.documents) ? t.documents[0] : null;
  const doc = docRow
    ? {
        name: docRow.file_name ?? docRow.original_name ?? 'document',
        size: docRow.file_size ?? docRow.size ?? null,
        mimeType: docRow.mime_type ?? docRow.content_type ?? null,
        id: docRow.id,
        status: 'approved' as const,
      }
    : null;
  return {
    id: t.id,
    ref: t.reference_number ?? '',
    clientId: t.client_id,
    originCountry,
    originPlace: meta.origin_place_id ?? t.origin_address ?? '',
    destination,
    description: t.goods_description ?? '',
    quantity: t.goods_quantity ?? 0,
    unit: (t.goods_unit as TransitRequest['unit']) ?? 'units',
    value: t.commercial_value ?? 0,
    currency: (t.currency as TransitRequest['currency']) ?? 'TND',
    doc,
    invoiceNumber: t.invoice_number ?? '',
    supplierName: meta.supplier_name ?? '',
    invoiceDate: t.invoice_date ?? meta.invoice_date ?? '',
    createdAt: t.created_at ?? t.submitted_at ?? new Date().toISOString(),
    selectedOfferId: t.selected_offer_id ?? null,
    steps: mapSteps(t?.dossier?.stages),
    paid,
    feeAmount: pay?.amount != null ? Number(pay.amount) : null,
    payRef: paid ? (pay?.reference_number ?? pay?.reference ?? null) : null,
    clientContact: t?.client
      ? { name: t.client.name ?? '', phone: t.client.phone ?? '', email: t.client.email ?? '' }
      : undefined,
  };
}

// ── offer mapping ────────────────────────────────────────────────────────

function mapOffer(o: any): Offer {
  return {
    id: o.id,
    requestId: o.request_id,
    proId: o.providerUserId ?? o.provider_user_id ?? o.provider_profile_id,
    proName: o.providerName ?? o.contact_name ?? '',
    proVerified: !!o.providerVerified,
    proPhone: o.contact_phone ?? '',
    proEmail: o.contact_email ?? '',
    price: o.total_price ?? 0,
    fees: (o.charges ?? []).map((c: any) => ({ label: c.description ?? c.label ?? '', amount: c.amount ?? 0 })),
    days: o.service_duration_days ?? 0,
    included: (o.inclusions ?? []).map((i: any) => i.description ?? i.label ?? ''),
    excluded: (o.exclusions ?? []).map((i: any) => i.description ?? i.label ?? ''),
    notes: o.additional_notes ?? o.notes ?? '',
    extraDoc: null,
    createdAt: o.submitted_at ?? o.created_at ?? new Date().toISOString(),
    expiresAt: o.expires_at ?? new Date(Date.now() + 864e5).toISOString(),
  };
}

const NOTIF_KEYS: Record<string, [string, string]> = {
  REQUEST_CREATED: ['notif.requestCreatedT', 'notif.requestCreatedB'],
  NEW_REQUEST: ['notif.newRequestT', 'notif.newRequestB'],
  NEW_OFFER: ['notif.newOfferT', 'notif.newOfferB'],
  OFFER_RECEIVED: ['notif.newOfferT', 'notif.newOfferB'],
  OFFER_SELECTED: ['notif.chosenClientT', 'notif.chosenClientB'],
  OFFER_ACCEPTED: ['notif.chosenClientT', 'notif.chosenClientB'],
  OFFER_NOT_SELECTED: ['notif.notChosenT', 'notif.notChosenB'],
  STAGE_UPDATED: ['notif.stepT', 'notif.stepB'],
  FILE_COMPLETED: ['notif.doneT', 'notif.doneB'],
  PAYMENT_CONFIRMED: ['notif.feeClientT', 'notif.feeClientB'],
  PROVIDER_APPROVED: ['notif.approvedT', 'notif.approvedB'],
  PROVIDER_REJECTED: ['notif.rejectedT', 'notif.rejectedB'],
};

function notifKeysFor(type: string): [string, string] {
  if (type === 'OFFER_SELECTED' || type === 'OFFER_ACCEPTED') {
    return currentUser != null && currentUser.role !== 'client'
      ? ['notif.chosenProT', 'notif.chosenProB']
      : ['notif.chosenClientT', 'notif.chosenClientB'];
  }
  if (type === 'PAYMENT_CONFIRMED') {
    return currentUser != null && currentUser.role !== 'client'
      ? ['notif.feeProT', 'notif.feeProB']
      : ['notif.feeClientT', 'notif.feeClientB'];
  }
  return NOTIF_KEYS[type] ?? ['notif.requestCreatedT', 'notif.requestCreatedB'];
}

// ── settings ──────────────────────────────────────────────────────────────

const SETTINGS_KEY = 'tm.settings';

/** Last public settings seen, persisted so a cold start never waits for the
 *  network to know the WhatsApp contact. Falls back to the defaults. */
async function getPersistedSettings(): Promise<Settings> {
  try {
    const raw = await AsyncStorage.getItem(SETTINGS_KEY);
    // Les anciennes versions ont enregistré une redevance fixe : elle ne doit pas revenir.
    return raw ? { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>), fee: DEFAULT_SETTINGS.fee } : { ...DEFAULT_SETTINGS };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

async function loadSettings(): Promise<Settings> {
  const cached = getCached<Settings>('settings');
  if (cached) return cached;

  try {
    const wa = await apiGet<any>('/whatsapp/contact?locale=fr');
    const settings = {
      ...DEFAULT_SETTINGS,
      whatsappNumber: wa?.phone ?? DEFAULT_SETTINGS.whatsappNumber,
      whatsappOpenHour: wa?.openHour ?? DEFAULT_SETTINGS.whatsappOpenHour,
      whatsappCloseHour: wa?.closeHour ?? DEFAULT_SETTINGS.whatsappCloseHour,
    };
    setCache('settings', settings, CACHE_TTL.settings);
    void AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)).catch(() => undefined);
    return settings;
  } catch {
    return getPersistedSettings();
  }
}

// ── Location caching ──────────────────────────────────────────────────────

let locationsCache: Map<string, number> | null = null;

async function getLocationIdByCode(code: string): Promise<number | null> {
  if (locationsCache?.has(code)) return locationsCache.get(code) ?? null;

  // Load all locations if cache is empty
  if (!locationsCache) {
    try {
      const locs = await dedupedRequest('locations', () => apiGet<any[]>('/reference/locations'));
      locationsCache = new Map((locs ?? []).map((l: any) => [l.code, l.id]));
    } catch {
      locationsCache = new Map();
    }
  }
  return locationsCache.get(code) ?? null;
}

/** Warm the locations cache so creating a request does not wait for it. */
export function prefetchLocations(): void {
  void getLocationIdByCode('');
}

// ── ApiClient implementation ──────────────────────────────────────────────

export const realApi: ApiClient = {
  async getCachedSession() {
    // Local only (secure store + AsyncStorage): a few milliseconds, no network.
    const [token, settings] = await Promise.all([getAccessToken(), getPersistedSettings()]);
    if (!token) return { user: null, settings, hasToken: false };
    const user = await getCachedUser<PublicUser>().catch(() => null);
    if (user?.id) currentUser = user;
    return { user: user?.id ? user : null, settings, hasToken: true };
  },

  async getSession(opts?: { user?: PublicUser | null }) {
    // Public settings (WhatsApp contact) and the profile fetch are
    // independent — start both immediately instead of chaining them, and
    // never let settings block the authentication decision.
    const settingsPromise = loadSettings();
    // A caller-provided user (fresh from login/register) is already fully
    // resolved — skip the redundant GET /users/me round trip.
    if (opts && 'user' in opts) {
      return { user: opts.user ?? null, settings: await settingsPromise };
    }
    const token = await getAccessToken();
    if (!token) return { user: null, settings: await settingsPromise };
    try {
      const [user, settings] = await Promise.all([fetchMe(), settingsPromise]);
      return { user, settings };
    } catch (e) {
      const settings = await settingsPromise;
      if (e instanceof ApiError && e.code === 'unauthorized') return { user: null, settings };
      if (e instanceof ApiError && (e.code === 'network' || e.code === 'timeout')) {
        const cachedUser = await getCachedUser<PublicUser>().catch(() => null);
        if (cachedUser?.id && cachedUser.role !== 'client') {
          currentUser = cachedUser;
          return { user: cachedUser, settings };
        }
      }
      throw e;
    }
  },

async register(input: RegisterInput) {
    const firstName = input.firstName.trim();
    const lastName = input.lastName.trim();
    const base = {
      email: input.email,
      phone: input.phone,
      password: input.password,
      firstName,
      lastName,
      preferredLanguage: input.preferredLanguage ?? 'fr',
    };
    let res;
    if (input.role !== 'client') {
      // Provider registration requires additional fields per backend RegisterProviderDto.
      // The backend creates the provider profile in the same call, so the
      // response is already an authenticated session — no OTP/verification
      // step is required before the app can be used.
      res = await apiPost<any>('/auth/register/provider', {
        ...base,
        businessName: `${firstName} ${lastName}`,
        providerType: input.role.toUpperCase(),
        services: ['customs'], // Default service
        zones: ['rades', 'sousse'], // Default zones
      }, { auth: false });
    } else {
      res = await apiPost<any>('/auth/register/client', {
        ...base,
        companyName: undefined,
        preferredLanguage: 'fr',
      }, { auth: false });
    }
    // Registration returns the same token payload as login
    // ({ access_token, refresh_token, expires_in, user }).
    if (res?.access_token) {
      await setTokens(res.access_token, res.refresh_token ?? '');
    }
    return fetchMe();
  },

  async login(identifier: string, password: string) {
    const res = await apiPost<any>('/auth/login', { identifier: identifier.trim(), password }, { auth: false });
    await setTokens(res.access_token, res.refresh_token ?? '');
    // The login response already carries the user. For a client it is all the
    // app needs to open: skip the extra GET /users/me round trip (the full
    // profile is refreshed in the background by AppContext). Providers still
    // need their provider profile (verification status drives navigation).
    const quick = res?.user ? mapUser(res.user) : null;
    if (quick?.id && quick.role === 'client') {
      currentUser = quick;
      await cacheUser(quick);
      return quick;
    }
    return fetchMe();
  },

  /** Signs in (or up) with a Google ID token. `needsProfile`: a new account, role and phone still missing. */
  async googleLogin(input: GoogleLoginInput): Promise<PublicUser | GoogleProfile> {
    const res = await apiPost<any>('/auth/google', input, { auth: false });
    if (res?.needsProfile) return res as GoogleProfile;
    await setTokens(res.access_token, res.refresh_token ?? '');
    return fetchMe();
  },

  async logout() {
    const refresh = await getRefreshToken();
    // Clear local auth state FIRST so the UI can never remain authenticated
    // while the backend call is in flight, then revoke the server session
    // best-effort without blocking the logout flow. auth:false keeps the
    // request off the 401 → refresh → retry path entirely.
    currentUser = null;
    await clearTokens();
    invalidateCache('settings');
    if (refresh) {
      void apiPost('/auth/logout', { refreshToken: refresh }, { auth: false }).catch(() => undefined);
    }
  },

  async forgotPassword(email: string) {
    const res = await apiPost<any>('/auth/forgot-password', { email }, { auth: false });
    return { challengeId: res.challengeId };
  },

  async verifyResetOtp(email: string, otp: string, challengeId: string) {
    const res = await apiPost<any>('/auth/verify-reset-otp', { email, otp, challengeId }, { auth: false });
    return { resetToken: res.resetToken };
  },

  async resetPassword(email: string, resetToken: string, newPassword: string) {
    await apiPost<any>('/auth/reset-password', { email, resetToken, newPassword, confirmPassword: newPassword }, { auth: false });
  },

  async resendResetOtp(email: string) {
    const res = await apiPost<any>('/auth/resend-reset-otp', { email }, { auth: false });
    return { challengeId: res.challengeId };
  },

  async submitProProfile(_userId: string, input: ProProfileInput) {
    await apiPatch('/users/me/provider-profile', {
      company: input.company,
      operations: input.operations,
      zones: input.zones,
      services: input.services,
    });
    invalidateCache('settings');
    return fetchMe();
  },

  async updateProfile(input: ProfileUpdateInput) {
    // PATCH /users/me accepts firstName/lastName and preferredLanguage;
    // omitted fields are preserved server-side. Note: the deployed
    // updateMe ignores a standalone `fullName` body field — it only reads
    // firstName/lastName — so a fullName-only payload would 400. Split it
    // locally into name parts instead of sending it.
    const body: Record<string, string> = {};
    if (input.firstName !== undefined) body.firstName = input.firstName;
    if (input.lastName !== undefined) body.lastName = input.lastName;
    if (input.fullName !== undefined && input.firstName === undefined && input.lastName === undefined) {
      const parts = input.fullName.trim().split(/\s+/).filter(Boolean);
      if (parts[0]) body.firstName = parts[0];
      if (parts.length > 1) body.lastName = parts.slice(1).join(' ');
    }
    if (input.preferredLanguage !== undefined) body.preferredLanguage = input.preferredLanguage;
    // dateOfBirth: only a real 'YYYY-MM-DD' string is forwarded — null/''
    // would reach new Date() server-side and must never be sent.
    if (input.dateOfBirth) body.dateOfBirth = input.dateOfBirth;
    if (Object.keys(body).length === 0) return currentUser ?? fetchMe();
    const res = await apiPatch<any>('/users/me', body);
    invalidateCache('settings');
    if (res?.id) {
      const user = mapUser(res, res?.providerProfile ?? res?.provider_profile);
      currentUser = user;
      await cacheUser(user);
      return user;
    }
    return fetchMe();
  },

  // Account deletion — real /auth/account-deletion/* flow:
  // request-otp → verify-otp (deletionToken) → confirm (terminal deletion).
  async requestAccountDeletionOtp() {
    return requestDeletionOtp();
  },

  async verifyAccountDeletionOtp(challengeId: string, otp: string) {
    return verifyDeletionOtp(challengeId, otp);
  },

  async confirmAccountDeletion(deletionToken: string) {
    return confirmDeletion(deletionToken);
  },

  async createRequest(_clientId: string, input: RequestInput) {
    const isImport = input.originCountry === 'china';
    const destinationLocationId = await getLocationIdByCode(PLACE_TO_LOCATION[input.destination] ?? '');
    const t = await apiPost<any>('/transits', {
      origin: isImport ? 'Chine' : 'Tunisie',
      destination: isImport ? 'Tunisie' : 'Chine',
      portAirport: input.destination,
      commercialValue: input.value,
      currency: input.currency,
      goodsType: input.description.slice(0, 120) || 'Marchandises',
      goodsDescription: input.description,
      goodsQuantity: input.quantity,
      goodsUnit: input.unit,
      invoiceNumber: input.invoiceNumber || undefined,
      originAddress: input.originPlace,
      destinationAddress: input.destination,
      destinationLocationId,
      originPlaceId: input.originPlace,
      destinationPlaceId: input.destination,
      documentIds: input.doc?.id ? [input.doc.id] : undefined,
      notes: [input.supplierName && `Fournisseur: ${input.supplierName}`, input.invoiceDate && `Facture: ${input.invoiceDate}`].filter(Boolean).join(' | ') || undefined,
    });
    return mapTransit(t);
  },

  async getTransit(transitId: string) {
    const t = await apiGet<any>(`/transits/${transitId}`);
    return mapTransit(t);
  },

  async listClientRequests(_clientId: string) {
    const [transits, offersRes] = await Promise.all([
      dedupedRequest('transits', () => apiGet<any[]>('/transits')),
      dedupedRequest('offers', () => apiGet<any>('/offers?pageSize=100')),
    ]);
    const myIds = new Set((transits ?? []).map((t: any) => t.id));
    const offers = ((offersRes?.data ?? offersRes ?? []) as any[])
      .filter((o: any) => myIds.has(o.request_id))
      .map(mapOffer);
    return { requests: (transits ?? []).map(mapTransit), offers };
  },

  async chooseOffer(_clientId: string, offerId: string) {
    const offer = await apiPost<any>(`/offers/${offerId}/accept`, { offerId });
    const transit = await apiGet<any>(`/transits/${offer.request_id}`);
    return mapTransit(transit);
  },

  async createFeePayment(_clientId: string, requestId: string): Promise<CreateFeePaymentResult> {
    const quote = await apiGet<any>(`/payments/quote?requestId=${requestId}`);
    const payment = await apiPost<any>('/payments', {
      requestType: 'TRANSIT',
      requestId,
      offerId: quote.offerId,
      amount: quote.amount,
      currency: quote.currency ?? 'TND',
      type: 'ONLINE',
    });
    return {
      paymentId: payment.id,
      amount: payment.amount ?? quote.amount,
      redirectUrl: payment.paymentUrl ?? payment.gateway_reference ?? '',
      paid: payment.status === 'succeeded',
    };
  },

  async getPaymentStatus(paymentId: string) {
    const p = await apiGet<any>(`/payments/${paymentId}`);
    return { status: p.status, amount: p.amount, referenceNumber: p.reference_number };
  },

  async confirmFeePayment(paymentId: string) {
    const p = await apiGet<any>(`/payments/${paymentId}`);
    if (p.status === 'failed' || p.status === 'cancelled') {
      throw new ApiError('paymentFailed', 'Payment declined or cancelled');
    }
    if (p.status !== 'succeeded') {
      throw new ApiError('paymentPending', 'Payment not confirmed yet');
    }
    const dossier = await apiGet<any>(`/execution-dossiers/${p.execution_file_id}`);
    const transit = await apiGet<any>(`/transits/${dossier.request_id}`);
    return mapTransit(transit);
  },

  async listProData(_proId: string) {
    const [transits, offersRes] = await Promise.all([
      dedupedRequest('transits', () => apiGet<any[]>('/transits')),
      dedupedRequest('offers', () => apiGet<any>('/offers?pageSize=100')),
    ]);
    const myUserId = currentUser?.id;
    const allOffers = ((offersRes?.data ?? offersRes ?? []) as any[]).map(mapOffer);
    const myOffers = allOffers.filter((o) => o.proId === myUserId);
    const requests: TransitRequest[] = [];
    const available: TransitRequest[] = [];
    for (const t of transits ?? []) {
      const mapped = mapTransit(t);
      // Toute demande sur laquelle j'ai une offre (en attente, choisie ou refusée)
      // doit rester consultable depuis « Mes offres ».
      if (myOffers.some((o) => o.requestId === mapped.id)) requests.push(mapped);
      else if (!mapped.selectedOfferId) available.push(mapped);
    }
    return { available, offers: myOffers, requests };
  },

  async createOffer(_proId: string, requestId: string, input: OfferInput) {
    const o = await apiPost<any>('/offers', {
      requestType: 'TRANSIT',
      requestId,
      amount: input.price,
      currency: 'TND',
      serviceDurationDays: input.days,
      fees: (input.fees ?? []).map((f) => ({ label: f.label, amount: f.amount })),
      inclusions: [
        ...(input.included ?? []).map((l) => ({ label: l })),
        ...(input.excluded ?? []).map((l) => ({ label: l, included: false })),
      ],
      notes: input.notes,
      documentIds: input.extraDoc?.id ? [input.extraDoc.id] : undefined,
    });
    return mapOffer(o);
  },

  async updateStep(_proId: string, requestId: string, stepId: number, input: StepInput) {
    // No endpoint exists to revert a stage to `todo`; treat it as a read-only no-op.
    if (input.status === 'todo') {
      const current = await apiGet<any>(`/transits/${requestId}`);
      return mapTransit(current);
    }
    const dossier = await apiGet<any>(`/execution-dossiers/transit/${requestId}`);
    if (!dossier?.id) throw new ApiError('notFound');
    const stage = (dossier.stages ?? []).find(
      (s: any) => (s.sequence_number ?? s.stageNumber) === stepId,
    );
    if (!stage) throw new ApiError('notFound');
    const remarks = input.note || undefined;
    const outcome =
      input.result === 'provisoire' ? 'provisional' :
      input.result === 'rejete' ? 'rejected' : undefined;
    // Stage 5 requires an outcome (provisional/rejected) before completion.
    if (stepId === RESULT_STEP && input.status === 'done' && !outcome) {
      throw new ApiError('resultRequired', 'Outcome required for stage 5');
    }
    if (input.status === 'doing') {
      if ((stage.status ?? '').startsWith('not')) {
        await apiPatch(`/execution-dossiers/${dossier.id}/stages/${stepId}/start`, { stageNumber: stepId, remarks, outcome });
      } else {
        return mapTransit(await apiGet<any>(`/transits/${requestId}`));
      }
    } else if (input.status === 'done') {
      if ((stage.status ?? '').startsWith('not')) {
        await apiPatch(`/execution-dossiers/${dossier.id}/stages/${stepId}/start`, { stageNumber: stepId });
      }
      await apiPatch(`/execution-dossiers/${dossier.id}/stages/${stepId}/complete`, { stageNumber: stepId, remarks, outcome });
    }
    const transit = await apiGet<any>(`/transits/${requestId}`);
    return mapTransit(transit);
  },

  async listNotifications(_userId: string) {
    const list = await dedupedRequest('notifications', () => apiGet<any[]>('/notifications?pageSize=100'));
    return (list ?? []).map((n: any) => {
      let params: Record<string, string | number> | undefined;
      if (n.metadata && typeof n.metadata === 'object') params = n.metadata;
      else if (typeof n.body === 'string') {
        try { params = JSON.parse(n.body); } catch { /* ignore */ }
      }
      const [titleKey, bodyKey] = notifKeysFor(n.notification_type ?? n.type ?? '');
      return {
        id: n.id,
        userId: n.user_id,
        titleKey,
        bodyKey,
        params,
        createdAt: n.created_at,
        read: !!n.is_read,
      };
    });
  },

  async markNotificationsRead(_userId: string) {
    const list = await apiGet<any[]>('/notifications?pageSize=100');
    await Promise.all(
      (list ?? []).filter((n: any) => !n.is_read).map((n: any) =>
        apiPatch(`/notifications/${n.id}/read`).catch(() => undefined),
      ),
    );
  },

  async devSetVerification(): Promise<PublicUser> {
    throw new ApiError('forbidden', 'Admin verification endpoint required');
  },
  async devGenerateOffers(): Promise<void> {
    throw new ApiError('forbidden', 'Not available');
  },
  async devReset(): Promise<void> {
    currentUser = null;
    await clearTokens();
    invalidateCache('settings');
  },
};

// ── Professional documents ─────────────────────────────────────────────────────

export interface ProviderDocument {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  category: string;
  url: string;
  requestType?: string;
  requestId?: string;
  isValid: boolean;
  createdAt: string;
}

const EXT_BY_MIME: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
};

function resolveUploadFileName(
  name: string | undefined | null,
  uri: string,
  mimeType: string | null | undefined,
): string {
  // Prefer the picker's file name; fall back to the last URI segment.
  let base = (name ?? '').trim();
  if (!base) {
    const segment = uri.split('?')[0].split('/').pop() ?? '';
    try {
      base = decodeURIComponent(segment);
    } catch {
      base = segment;
    }
  }
  if (!base) base = 'document';
  // Ensure the name carries an extension: the backend validates magic bytes
  // and uses the extension for storage paths.
  if (!/\.[a-z0-9]{2,5}$/i.test(base)) {
    const ext = EXT_BY_MIME[mimeType ?? ''] ?? '.bin';
    base = `${base}${ext}`;
  }
  return base;
}

function resolveUploadMime(
  name: string,
  mimeType: string | null | undefined,
): string {
  if (mimeType && mimeType !== 'application/octet-stream') return mimeType;
  const ext = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  const byExt: Record<string, string> = {
    pdf: 'application/pdf',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  };
  return (ext && byExt[ext]) || mimeType || 'application/octet-stream';
}

export async function uploadDocument(
  file: { uri: string; name: string; mimeType?: string | null; size?: number | null },
  category: string,
  opts?: { requestType?: 'TRANSIT'; requestId?: string; offerId?: string; context?: string },
): Promise<ProviderDocument> {
  const fileName = resolveUploadFileName(file.name, file.uri, file.mimeType);
  const mimeType = resolveUploadMime(fileName, file.mimeType);
  const form = new FormData();
  // React Native multipart file part: { uri, name, type }.
  // Do NOT set Content-Type manually — XHR generates the boundary.
  form.append('file', {
    uri: file.uri,
    name: fileName,
    type: mimeType,
  } as any);
  // Only fields declared by the backend DocumentCategoryDto are sent. The
  // provider identity is derived server-side from the JWT; sending
  // `context`/`providerProfileId` is rejected by the global ValidationPipe
  // (forbidNonWhitelisted) and is never trusted for authorization.
  form.append('category', category);
  if (opts?.context) form.append('context', opts.context);
  if (opts?.requestType) form.append('requestType', opts.requestType);
  if (opts?.requestId) form.append('requestId', opts.requestId);
  if (opts?.offerId) form.append('offerId', opts.offerId);

  const url = `${API_BASE_URL}/documents/upload`;

  const send = async (): Promise<ProviderDocument> =>
    new Promise<ProviderDocument>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      xhr.timeout = 60000;
      getAccessToken().then((token) => {
        if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        xhr.onload = () => {
          let json: any = null;
          try { json = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch { /* non-JSON */ }
          const data = json && typeof json === 'object' && 'success' in json && 'data' in json ? json.data : json;
          if (xhr.status >= 200 && xhr.status < 300) {
            // Provider/request document rows use file_name/file_size/mime_type;
            // request documents use original_name/size. Normalise both.
            resolve({
              id: data?.id,
              originalName: data?.originalName ?? data?.original_name ?? data?.file_name ?? fileName,
              mimeType: data?.mimeType ?? data?.mime_type ?? mimeType,
              size: data?.size ?? data?.file_size ?? file.size ?? 0,
              category: data?.category ?? data?.description ?? category,
              url: data?.url ?? '',
              requestType: data?.requestType ?? data?.request_type ?? '',
              requestId: data?.requestId ?? data?.request_id ?? '',
              isValid: data?.isValid ?? true,
              createdAt: data?.createdAt ?? data?.created_at ?? new Date().toISOString(),
            } as ProviderDocument);
          } else {
            reject(new ApiError('server', json?.message ?? 'Upload failed', xhr.status));
          }
        };
        xhr.onerror = () => reject(new ApiError('network', 'Network error', undefined));
        xhr.ontimeout = () => reject(new ApiError('timeout', 'Upload timed out', undefined));
        xhr.send(form as any);
      }).catch(reject);
    });

  try {
    return await send();
  } catch (e) {
    // Expired access token: refresh once through the shared single-flight
    // helper and retry exactly once (the request is not yet committed server-side
    // on a 401, so the retry cannot create a duplicate document).
    if (e instanceof ApiError && e.status === 401) {
      const ok = await refreshSession();
      if (ok) return send();
      await clearTokens();
      throw new ApiError('unauthorized', 'Session expired', 401);
    }
    throw e;
  }
}

export async function getDocument(id: string): Promise<ProviderDocument> {
  return apiGet<ProviderDocument>(`/documents/${id}`);
}

export async function getDocumentDownloadUrl(id: string): Promise<string> {
  const res = await apiGet<{ url?: string } | string>(`/documents/${id}/download`);
  if (typeof res === 'string') return res;
  return res?.url ?? '';
}

export async function deleteDocument(id: string): Promise<void> {
  await apiDelete(`/documents/${id}`);
}

// Export cache utilities for testing/debugging
export const apiCache = {
  get: getCached,
  set: setCache,
  invalidate: invalidateCache,
  clear: () => cache.clear(),
};
