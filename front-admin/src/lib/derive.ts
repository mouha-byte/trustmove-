import type { OfferState, RequestState } from '../types';

/** Minimal shape of a backend transit/request record. */
export interface BackendTransit {
  id: string;
  reference_number?: string;
  ref?: string;
  created_at?: string;
  createdAt?: string;
  selected_offer_id?: string;
  selectedOfferId?: string | null;
  status?: string;
  steps?: BackendStep[];
  goods_description?: string;
  description?: string;
  origin?: string;
  destination?: string;
  port_airport?: string;
  origin_place?: string;
  zone?: string;
  goods_quantity?: number;
  quantity?: number;
  goods_unit?: string;
  unit?: string;
  commercial_value?: number;
  value?: number;
  currency?: string;
  client_name?: string;
  client_phone?: string;
  phone?: string;
  payment?: BackendPayment | null;
  document_name?: string;
}

/** Minimal shape of a backend offer record. */
export interface BackendOffer {
  id: string;
  request_id?: string;
  requestId?: string;
  provider_id?: string;
  providerId?: string;
  amount?: number;
  price?: number;
  currency?: string;
  status?: string;
  valid_until?: string;
  validUntil?: string;
  selected_at?: string;
  selectedAt?: string | null;
  notes?: string;
  created_at?: string;
  createdAt?: string;
  service_duration_days?: number;
  days?: number;
  fees?: any[];
  inclusions?: any[];
  provider_name?: string;
  pro?: { company?: string; name?: string };
}

/** Minimal shape of a backend step record. */
export interface BackendStep {
  id: number;
  status: 'todo' | 'doing' | 'done';
  date: string | null;
  note: string;
  result: 'provisoire' | 'rejete' | null;
}

/** Minimal shape of a backend payment record. */
export interface BackendPayment {
  method?: 'ONLINE' | 'LOCAL' | 'konnect' | 'local';
  amount?: number;
  paid_at?: string;
  paidAt?: string;
  reference_number?: string;
  ref?: string;
  confirmed_by?: string;
  confirmedBy?: string;
}

export function computeFee(fee: { mode: 'fixed' | 'percent'; fixedTnd: number; percent: number; minTnd: number }, offerPriceTnd: number): number {
  if (fee.mode === 'fixed') return fee.fixedTnd;
  const percentageAmount = Math.round((fee.percent / 100 * offerPriceTnd + Number.EPSILON) * 100) / 100;
  return Math.max(fee.minTnd, percentageAmount);
}

export function requestState(r: BackendTransit, offers: any[]): RequestState {
  const steps = r.steps ?? [];
  if (steps.find((s) => s.id === 10)?.status === 'done') return 'completed';
  if (r.selected_offer_id ?? r.selectedOfferId) return 'inProgress';
  if (offers.some((o) => (o.request_id ?? o.requestId) === r.id)) return 'hasOffers';
  return 'awaiting';
}

export function offerState(o: BackendOffer, r: BackendTransit | undefined, now = Date.now()): OfferState {
  const selectedId = r ? (r.selected_offer_id ?? r.selectedOfferId) : undefined;
  if (selectedId) return selectedId === o.id ? 'selected' : 'rejected';
  return now > new Date(o.valid_until ?? o.validUntil ?? '').getTime() ? 'expired' : 'pending';
}

/** Première étape non terminée (10 si tout est fait). */
export function currentStep(r: BackendTransit): number {
  const s = (r.steps ?? []).find((x) => x.status !== 'done');
  return s ? Math.min(s.id, 10) : 10;
}

export const doneCount = (r: BackendTransit) => (r.steps ?? []).filter((s) => s.id <= 10 && s.status === 'done').length;

export const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
export const fmtDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
export const fmtMoney = (n: number | null | undefined) => (n == null ? '—' : n.toLocaleString('fr-FR'));
export const fmtSize = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} Mo` : `${Math.max(1, Math.round(b / 1024))} Ko`);

// ---------------------------------------------------------------------------
// Safe display text — never render "[object Object]" or "undefined"
// ---------------------------------------------------------------------------

/**
 * Extract a readable string from a value that may be a string, number, or a
 * nested/i18n object (e.g. { fr: '...', en: '...' } or { code, name, label }).
 * Returns null when no usable text exists — NEVER returns "[object Object]".
 */
export function displayText(value: unknown): string | null {
  if (typeof value === 'string') {
    const t = value.trim();
    return t || null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    for (const key of ['fr', 'name', 'label', 'title', 'code', 'value']) {
      const v = displayText(o[key]);
      if (v) return v;
    }
    for (const v of Object.values(o)) {
      const t = displayText(v);
      if (t) return t;
    }
  }
  return null;
}

/**
 * Join a list whose entries may be strings or objects ({code,name,label}…).
 * Returns null when nothing displayable is found.
 */
export function joinLabels(list: unknown, sep = ', '): string | null {
  if (Array.isArray(list)) {
    const parts = list.map(displayText).filter((x): x is string => !!x);
    return parts.length ? parts.join(sep) : null;
  }
  return displayText(list);
}

/** displayText with a visible fallback for genuinely absent values. */
export const missingText = (value: unknown, fallback = 'Non renseigné'): string =>
  displayText(value) ?? fallback;
