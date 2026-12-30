import type { FeeSettings, Offer, OfferState, RequestState, Role, TransitRequest } from '../types';
import { OFFPLATFORM_STEPS, STEP_COUNT } from '../data/options';

export function requestState(r: TransitRequest, offers: Offer[]): RequestState {
  if (r.steps.find((s) => s.id === STEP_COUNT)?.status === 'done') return 'completed';
  if (r.selectedOfferId) return 'inProgress';
  if (offers.some((o) => o.requestId === r.id)) return 'hasOffers';
  return 'awaiting';
}

/** Cahier §7.2.4 : états d'une offre — en attente / choisie / non choisie / expirée. */
export function offerState(o: Offer, r: TransitRequest | undefined, now = Date.now()): OfferState {
  if (r?.selectedOfferId) return r.selectedOfferId === o.id ? 'selected' : 'rejected';
  return now > new Date(o.expiresAt).getTime() ? 'expired' : 'pending';
}

export function remaining(expiresAt: string, now = Date.now()): { ms: number; label: string } {
  const ms = Math.max(0, new Date(expiresAt).getTime() - now);
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return { ms, label: `${p(h)}:${p(m)}:${p(sec)}` };
}

export function doneCount(r: TransitRequest): number {
  return r.steps.filter((s) => s.status === 'done').length;
}

export type NextStep =
  | { role: Exclude<Role, 'client'>; stepId: number }
  | { role: 'client'; action: 'payFee' | 'payOffPlatform' | 'wait' };

export function nextStepFor(role: Role, request: TransitRequest): NextStep {
  if (role !== 'client') {
    const step = request.steps.find((s) => s.status !== 'done');
    return { role, stepId: step?.id ?? STEP_COUNT };
  }
  if (!request.paid) return { role, action: 'payFee' };
  if (request.steps.some((s) => OFFPLATFORM_STEPS.includes(s.id) && s.status !== 'done')) {
    return { role, action: 'payOffPlatform' };
  }
  return { role, action: 'wait' };
}

export function formatDate(iso: string, lang: string): string {
  try {
    return new Date(iso).toLocaleDateString(lang === 'ar' ? 'ar-TN' : lang === 'en' ? 'en-GB' : 'fr-FR', {
      day: '2-digit', month: 'short', year: 'numeric',
    });
  } catch {
    return iso.slice(0, 10);
  }
}

export function formatMoney(n: number, lang: string): string {
  try {
    return n.toLocaleString(lang === 'ar' ? 'ar-TN' : lang === 'en' ? 'en-GB' : 'fr-FR');
  } catch {
    return String(n);
  }
}

export function computeFee(fee: FeeSettings, chosenOfferPrice: number): number {
  if (fee.mode === 'fixed') return Math.round(fee.fixedTnd * 100) / 100;
  // Arrondi au millime, comme le serveur.
  const percentageAmount = Math.round(chosenOfferPrice * (fee.percent / 100) * 1000) / 1000;
  return Math.max(fee.minTnd, percentageAmount);
}
