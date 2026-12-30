import { displayText } from './derive';
import type {
  ExecutionStageRecord,
  TransitOffer,
} from '../api/api.types';

/**
 * Execution-dossier display helpers.
 *
 * Internal UUIDs (stage.id, offer.id, provider_profile_id, …) are NEVER used
 * as user-facing labels — they stay in the data model only for React keys
 * and API calls. Titles come from the backend-resolved template name
 * (execution_stage_templates.name_i18n) or degrade to "Étape N".
 */

export const EXECUTION_STAGE_STATUS_LABEL: Record<string, string> = {
  not_started: 'Non commencée',
  in_progress: 'En cours',
  completed: 'Terminée',
};

export function executionStageStatusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  return EXECUTION_STAGE_STATUS_LABEL[status] ?? 'Statut inconnu';
}

export function executionStageStatusTone(status: string | null | undefined): 'ok' | 'blue' | 'muted' {
  if (status === 'completed') return 'ok';
  if (status === 'in_progress') return 'blue';
  return 'muted';
}

/** Sequence number used for ordering and the "Étape N" fallback. */
export function stageSequence(stage: ExecutionStageRecord): number {
  return Number(stage.sequence_number ?? stage.stageNumber ?? 0);
}

/**
 * Human-readable step title. Prefers the backend-resolved title
 * (localized template name). Falls back to "Étape N" — never the UUID,
 * never the raw slug `code`.
 */
export function executionStageTitle(stage: ExecutionStageRecord): string {
  const candidate =
    displayText(stage.title) ??
    displayText(stage.templateName) ??
    displayText(stage.execution_stage_templates?.name_i18n);
  const code = displayText(stage.code);
  // When the backend could not resolve a template it may echo the slug code
  // as the title — treat that as "no real title" and use the position.
  if (candidate && (!code || candidate.toLowerCase() !== code.toLowerCase())) {
    return candidate;
  }
  const seq = stageSequence(stage);
  return seq > 0 ? `Étape ${seq}` : 'Étape';
}

export function sortedExecutionStages(stages: ExecutionStageRecord[] | null | undefined): ExecutionStageRecord[] {
  // Step 11 « Fin de mission » is hidden: the server completes it with step 10.
  return (stages ?? []).filter((s) => stageSequence(s) <= 10).sort((a, b) => stageSequence(a) - stageSequence(b));
}

export function completedStageCount(stages: ExecutionStageRecord[] | null | undefined): number {
  return (stages ?? []).filter((s) => s.status === 'completed').length;
}

export const OFFER_STATUS_LABEL: Record<string, string> = {
  pending: 'En attente',
  selected: 'Sélectionnée',
  not_selected: 'Non retenue',
  expired: 'Expirée',
  cancelled: 'Annulée',
};

export function offerStatusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  return OFFER_STATUS_LABEL[status] ?? 'Statut inconnu';
}

export function offerStatusTone(status: string | null | undefined): 'ok' | 'blue' | 'warn' | 'muted' {
  if (status === 'selected') return 'ok';
  if (status === 'pending') return 'blue';
  if (status === 'expired' || status === 'cancelled') return 'warn';
  return 'muted';
}

export const DOSSIER_STATUS_LABEL: Record<string, string> = {
  in_progress: 'En cours',
  completed: 'Terminée',
  cancelled: 'Annulée',
  suspended: 'Suspendu',
};

export function dossierStatusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  return DOSSIER_STATUS_LABEL[status] ?? 'Statut inconnu';
}

export function dossierStatusTone(status: string | null | undefined): 'ok' | 'blue' | 'warn' | 'muted' {
  if (status === 'completed') return 'ok';
  if (status === 'in_progress') return 'blue';
  if (status === 'cancelled' || status === 'suspended') return 'warn';
  return 'muted';
}

export const PAYMENT_STATUS_LABEL: Record<string, string> = {
  succeeded: 'Payé',
  pending: 'En attente',
  processing: 'En cours de traitement',
  none: 'Aucun paiement',
};

export function paymentStatusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  return PAYMENT_STATUS_LABEL[status] ?? 'Statut inconnu';
}

export const REQUEST_STATUS_LABEL: Record<string, string> = {
  new: 'Nouvelle',
  pending_offers: "En attente d'offres",
  has_offers: 'Offres reçues',
  offer_selected: 'Offre sélectionnée',
  in_progress: 'En cours',
  completed: 'Terminée',
  cancelled: 'Annulée',
};

export function requestStatusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  return REQUEST_STATUS_LABEL[status] ?? 'Statut inconnu';
}

export const REQUEST_TYPE_LABEL: Record<string, string> = {
  customs: 'Dédouanement',
  transport: 'Transport',
};

export function requestTypeLabel(type: string | null | undefined): string {
  if (!type) return '—';
  return REQUEST_TYPE_LABEL[type] ?? type;
}

export const STAGE_OUTCOME_LABEL: Record<string, string> = {
  provisional: 'Provisoire',
  provisoire: 'Provisoire',
  rejected: 'Rejeté',
  rejete: 'Rejeté',
  conforme: 'Conforme',
  approved: 'Approuvé',
};

export function stageOutcomeLabel(outcome: string | null | undefined): string | null {
  const text = displayText(outcome);
  if (!text) return null;
  return STAGE_OUTCOME_LABEL[text.toLowerCase()] ?? text;
}

/**
 * Normalize an offer row (snake_case from the API, camelCase tolerated) into
 * the TransitOffer view model. Returns null for unusable rows.
 */
export function normalizeTransitOffer(raw: unknown): TransitOffer | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = displayText(o.id);
  if (!id) return null;
  const num = (v: unknown) => (typeof v === 'number' ? v : v == null ? null : Number(v));
  const str = (v: unknown) => displayText(v);
  return {
    id,
    request_id: str(o.request_id ?? o.requestId),
    provider_profile_id: str(o.provider_profile_id ?? o.providerProfileId),
    providerName: str(o.providerName ?? o.provider_name),
    total_price: num(o.total_price ?? o.totalPrice ?? o.amount ?? o.price),
    currency: str(o.currency),
    status: str(o.status),
    submitted_at: str(o.submitted_at ?? o.submittedAt),
    selected_at: str(o.selected_at ?? o.selectedAt),
    expires_at: str(o.expires_at ?? o.expiresAt),
    service_duration_days: num(o.service_duration_days ?? o.serviceDurationDays),
    created_at: str(o.created_at ?? o.createdAt),
  };
}
