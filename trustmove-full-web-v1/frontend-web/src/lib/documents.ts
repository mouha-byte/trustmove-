/**
 * Document category definitions and French labels.
 * Must stay in sync with backend DocumentCategoryInput (api/api.types.ts:219)
 * and the provider_documents / document_types tables.
 */

import type { DocumentResponse } from '../api/api.types';
import { displayText } from './derive';

export type DocumentCategory =
  | 'patente'
  | 'commercial_register'
  | 'identity'
  | 'commercial_invoice'
  | 'transport_document'
  | 'insurance_document'
  | 'other';

export const DOCUMENT_CATEGORIES: DocumentCategory[] = [
  'patente',
  'commercial_register',
  'identity',
  'commercial_invoice',
  'transport_document',
  'insurance_document',
  'other',
];

export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = {
  patente: 'Patente',
  commercial_register: 'Registre de commerce',
  identity: 'Pièce d\'identité',
  commercial_invoice: 'Facture commerciale',
  transport_document: 'Document de transport',
  insurance_document: 'Document d\'assurance',
  other: 'Autre document',
};

export const REQUIRED_DOCUMENT_CATEGORIES: DocumentCategory[] = [
  'patente',
  'commercial_register',
];

/**
 * Categories that can actually exist in provider_documents.
 *
 * The backend document_types.applies_to scope commercial_invoice,
 * transport_document and insurance_document to request/offer/execution
 * contexts — they live in request_documents/offer_documents and can never
 * appear in a provider profile. Rendering them as provider checklist slots
 * produces permanent false "Document manquant" entries.
 *
 * Admin screens should prefer the GET /admin/providers/:id/document-requirements
 * matrix (backend source of truth) and use this list only as fallback.
 */
export const PROVIDER_DOCUMENT_CATEGORIES: DocumentCategory[] = [
  'patente',
  'commercial_register',
  'identity',
  'other',
];

export function getDocumentCategoryLabel(category: string): string {
  return DOCUMENT_CATEGORY_LABELS[category as DocumentCategory] ?? category;
}

/**
 * Verification decisions available for a document in a given status.
 * Only meaningful transitions are returned — e.g. 'reset' (remettre en
 * attente) is never offered while the document is already pending.
 * All map to PATCH /documents/:id/verify statuses accepted by the backend.
 */
export function allowedDocumentDecisions(
  status: DocumentStatus,
): Array<'validate' | 'reject' | 'reset'> {
  const out: Array<'validate' | 'reject' | 'reset'> = [];
  if (status === 'pending' || status === 'rejected') out.push('validate');
  if (status === 'pending' || status === 'approved') out.push('reject');
  if (status !== 'pending' && status !== 'missing') out.push('reset');
  return out;
}

export function isRequiredDocumentCategory(category: string): boolean {
  return REQUIRED_DOCUMENT_CATEGORIES.includes(category as DocumentCategory);
}

// ---------------------------------------------------------------------------
// Provider upload slots from the backend document_types catalog
// ---------------------------------------------------------------------------

export interface ProviderDocumentSlot {
  code: string;
  label: string;
  required: boolean;
}

/**
 * Build the TRANSITAIRE upload slots from GET /reference/document-types —
 * the backend catalog is the source of truth, so every provider-applicable
 * type gets its own independent upload card (no arbitrary limit).
 *
 * A type applies to providers when applies_to contains 'provider' or 'any'
 * (applies_to may be a string or an array depending on the schema version).
 * required_for === 'verification' marks the slot as required.
 *
 * Returns an empty array when the catalog yields no provider-applicable
 * types — callers should then fall back to PROVIDER_DOCUMENT_CATEGORIES.
 */
export function providerDocumentSlotsFromTypes(raw: unknown): ProviderDocumentSlot[] {
  if (!Array.isArray(raw)) return [];
  const slots: ProviderDocumentSlot[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const dt = entry as Record<string, unknown>;
    if (dt.active === false) continue;

    const code = normalizeDocumentCategory(displayText(dt.code) ?? '');
    if (!code || seen.has(code) || NON_PROVIDER_DOCUMENT_CATEGORIES.has(code)) continue;

    // Mirrors AdminService.getProviderDocumentRequirements: array values need
    // an exact 'provider'/'any' entry; a scalar applies_to also matches
    // 'providers'-style spellings via substring, and empty never applies.
    const appliesRaw = dt.applies_to ?? dt.appliesTo;
    const appliesToProvider = Array.isArray(appliesRaw)
      ? appliesRaw.some((v) => {
          const s = String(v ?? '').trim().toLowerCase();
          return s === 'provider' || s === 'any';
        })
      : (() => {
          const s = String(appliesRaw ?? '').trim().toLowerCase();
          return s === 'provider' || s === 'any' || s.includes('provider');
        })();
    if (!appliesToProvider) continue;

    const requiredFor = String(dt.required_for ?? dt.requiredFor ?? '')
      .trim()
      .toLowerCase();
    const label =
      displayText(dt.name_i18n) ??
      displayText(dt.nameI18n) ??
      displayText(dt.name) ??
      displayText(dt.label) ??
      getDocumentCategoryLabel(code);

    seen.add(code);
    slots.push({ code, label, required: requiredFor === 'verification' });
  }
  // Required slots first, preserving catalog order within each group.
  return slots.sort((a, b) => Number(b.required) - Number(a.required));
}

/**
 * Document codes that belong to request/offer/execution workflows and must
 * never appear in the TRANSITAIRE professional checklist, even if a stray
 * row exists in provider_documents.
 */
export const NON_PROVIDER_DOCUMENT_CATEGORIES = new Set<string>([
  'commercial_invoice',
  'transport_document',
  'insurance_document',
]);

export interface ProviderChecklistRequirement {
  code: string;
  required: boolean;
}

export type ProviderChecklist =
  | { status: 'error' }
  | { status: 'empty' }
  | {
      status: 'ok';
      categories: string[];
      requiredByCategory: ReadonlyMap<string, boolean>;
    };

/**
 * Categories that actually have an uploaded document, latest version per
 * category, excluding codes known to belong to request/offer/execution
 * workflows. Used by the "Documents professionnels" section which must only
 * render real uploaded files — never requirement placeholders.
 */
export function uploadedProviderCategories(docs: DocumentResponse[]): string[] {
  const latest = selectLatestDocuments(docs);
  return [...latest.keys()].filter((c) => !NON_PROVIDER_DOCUMENT_CATEGORIES.has(c));
}

/**
 * Build the TRANSITAIRE professional documents checklist from the
 * GET /admin/providers/:id/document-requirements matrix — the backend is the
 * source of truth, no hardcoded requirement list is ever substituted.
 *
 *  - requirements == null  → the API failed or was never fetched → 'error'
 *  - requirements == []    → legitimately no configured requirements → 'empty'
 *  - otherwise             → one slot per unique requirement code, plus any
 *    extra categories actually uploaded by this provider EXCEPT codes known
 *    to belong to client/request/offer/execution workflows.
 *
 * Matching is by normalized document code (stable identifier), never by
 * translated labels.
 */
export function buildProviderChecklist(
  requirements: ProviderChecklistRequirement[] | null | undefined,
  uploadedCategories: Iterable<string>,
): ProviderChecklist {
  if (!requirements) return { status: 'error' };

  const categories: string[] = [];
  const requiredByCategory = new Map<string, boolean>();
  const seen = new Set<string>();

  for (const r of requirements) {
    const c = normalizeDocumentCategory(r.code);
    if (!c || seen.has(c) || NON_PROVIDER_DOCUMENT_CATEGORIES.has(c)) continue;
    seen.add(c);
    categories.push(c);
    requiredByCategory.set(c, r.required === true);
  }

  if (categories.length === 0) return { status: 'empty' };

  for (const raw of uploadedCategories) {
    const c = normalizeDocumentCategory(raw);
    if (!c || seen.has(c) || NON_PROVIDER_DOCUMENT_CATEGORIES.has(c)) continue;
    seen.add(c);
    categories.push(c);
    requiredByCategory.set(c, false);
  }

  return { status: 'ok', categories, requiredByCategory };
}

export function isPreviewableMimeType(mimeType: string): boolean {
  return mimeType === 'application/pdf' || mimeType.startsWith('image/');
}

export function getPreviewType(mimeType: string): 'pdf' | 'image' | 'unsupported' {
  if (mimeType === 'application/pdf') return 'pdf';
  if (mimeType.startsWith('image/')) return 'image';
  return 'unsupported';
}

// ---------------------------------------------------------------------------
// Category normalization
// ---------------------------------------------------------------------------

/** Concatenated/camelCase aliases → canonical snake_case category. */
const CATEGORY_ALIASES: Record<string, DocumentCategory | string> = {
  commercialregister: 'commercial_register',
  commercialinvoice: 'commercial_invoice',
  transportdocument: 'transport_document',
  insurancedocument: 'insurance_document',
  identitydocument: 'identity',
  id: 'identity',
  pieceidentite: 'identity',
};

/**
 * Normalize any backend category spelling to the canonical lowercase
 * snake_case form used by DOCUMENT_CATEGORIES:
 *   PATENTE → patente, CommercialRegister → commercial_register,
 *   commercial_register → commercial_register, etc.
 */
export function normalizeDocumentCategory(raw: string): string {
  const s = raw.trim().toLowerCase().replace(/[\s\-]+/g, '_');
  if (!s) return '';
  return CATEGORY_ALIASES[s] ?? s;
}

// ---------------------------------------------------------------------------
// Document status model
// ---------------------------------------------------------------------------

export type DocumentStatus = 'missing' | 'pending' | 'approved' | 'rejected' | 'expired';

export const DOCUMENT_STATUS_LABELS: Record<DocumentStatus, string> = {
  missing: 'Document manquant',
  pending: 'En attente',
  approved: 'Approuvé',
  rejected: 'Rejeté',
  expired: 'Expiré',
};

const STATUS_ALIASES: Record<string, DocumentStatus> = {
  pending: 'pending',
  awaiting_review: 'pending',
  in_review: 'pending',
  submitted: 'pending',
  approved: 'approved',
  valid: 'approved',
  validated: 'approved',
  active: 'approved',
  rejected: 'rejected',
  refused: 'rejected',
  declined: 'rejected',
  disabled: 'rejected',
  expired: 'expired',
};

function normalizeStatusToken(raw: unknown): DocumentStatus | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  return STATUS_ALIASES[s] ?? null;
}

/**
 * Resolve the review status of a document record.
 *
 * Priority:
 *  1. Explicit backend status (status / verificationStatus / verification_status).
 *  2. Expiration date in the past → expired.
 *  3. rejectionReason present → rejected.
 *  4. isValid flag → approved.
 *  5. Otherwise → pending.
 *
 * A document with a record is NEVER reported as missing here — callers handle
 * the missing case by passing null/undefined.
 */
export function getDocumentStatus(doc: DocumentResponse | null | undefined): DocumentStatus {
  if (!doc) return 'missing';

  const explicit =
    normalizeStatusToken(doc.status) ??
    normalizeStatusToken(doc.verificationStatus) ??
    normalizeStatusToken(doc.verification_status);
  if (explicit) return explicit;

  if (doc.expiresAt) {
    const t = new Date(doc.expiresAt).getTime();
    if (Number.isFinite(t) && t < Date.now()) return 'expired';
  }
  if (doc.rejectionReason) return 'rejected';
  if (doc.isValid) return 'approved';
  return 'pending';
}

// ---------------------------------------------------------------------------
// Response normalization
// ---------------------------------------------------------------------------

const firstString = (...values: unknown[]): string => {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return v;
  }
  return '';
};

const firstNumber = (...values: unknown[]): number | null => {
  for (const v of values) {
    const n = typeof v === 'number' ? v : Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
};

/** Extract a string field from a value that may be a nested object (e.g. documentType: { code, name }). */
const fieldOf = (v: unknown, key: string): string => {
  if (v && typeof v === 'object') {
    return firstString((v as Record<string, unknown>)[key]);
  }
  return '';
};

/** First non-empty string among flat fields and nested documentType/document_type objects. */
const docTypeCode = (...values: unknown[]): string => {
  for (const v of values) {
    const s = fieldOf(v, 'code');
    if (s) return s;
    if (typeof v === 'string' && v.trim()) return v;
  }
  return '';
};

/**
 * Normalize a raw document entry (list rows and upload/download responses may
 * use different shapes) into DocumentResponse. Returns null when the entry has
 * no usable identity.
 */
export function normalizeDocumentResponse(doc: unknown): DocumentResponse | null {
  if (!doc || typeof doc !== 'object') return null;
  const d = doc as Record<string, unknown>;

  const id = firstString(d.id, d.documentId, d.document_id, d.documentID);
  if (!id) return null;

  const size = typeof d.size === 'number' ? d.size : Number(d.size ?? d.file_size ?? d.fileSize) || 0;
  const isValidRaw = d.isValid ?? d.is_valid ?? d.valid;
  const statusRaw = firstString(
    d.status,
    d.verificationStatus,
    d.verification_status,
    d.reviewStatus,
    d.review_status,
  );
  const statusToken = normalizeStatusToken(statusRaw);

  const rejectionReason = firstString(
    d.rejectionReason,
    d.rejection_reason,
    d.rejectedReason,
    d.rejected_reason,
    d.reviewNotes,
    d.review_notes,
    d.rejection_notes,
    d.verificationReason,
    d.verification_reason,
    d.reason,
  );

  const createdAt = firstString(
    d.createdAt,
    d.created_at,
    d.uploadedAt,
    d.uploaded_at,
    d.uploadDate,
    d.upload_date,
  );

  const isValid =
    isValidRaw === true ||
    isValidRaw === 'true' ||
    isValidRaw === 1 ||
    statusToken === 'approved';

  const mimeType = firstString(
    d.mimeType,
    d.mime_type,
    d.contentType,
    d.content_type,
    d.fileType,
    d.file_type,
  ) || 'application/octet-stream';

  const fileName = firstString(
    d.originalName,
    d.original_name,
    d.fileName,
    d.file_name,
    d.name,
    d.filename,
  ) || 'document';

  return {
    id,
    documentId: firstString(d.documentId, d.document_id, d.documentID) || undefined,
    documentTypeId: firstNumber(d.documentTypeId, d.document_type_id, d.documentTypeID, d.typeId, d.type_id),
    originalName: fileName,
    mimeType,
    size,
    category: normalizeDocumentCategory(
      firstString(
        d.category,
        d.type,
        d.documentCategory,
        d.document_category,
        d.doc_type,
        d.docType,
      ) ||
        docTypeCode(d.documentType, d.document_type, d.documentTypeCode, d.document_type_code),
    ),
    url: firstString(d.url, d.fileUrl, d.file_url, d.path, d.filePath, d.file_path),
    requestType: firstString(d.requestType, d.request_type),
    requestId: firstString(d.requestId, d.request_id),
    isValid,
    status: statusToken ?? null,
    createdAt,
    updatedAt: firstString(d.updatedAt, d.updated_at, d.modifiedAt, d.modified_at) || null,
    uploadedAt: firstString(d.uploadedAt, d.uploaded_at, d.uploadDate, d.upload_date) || null,
    expiresAt: firstString(d.expiresAt, d.expires_at, d.expiryDate, d.expiry_date) || null,
    rejectionReason: rejectionReason || null,
    filePath: firstString(d.filePath, d.file_path, d.storagePath, d.storage_path) || null,
    downloadUrl: firstString(d.downloadUrl, d.download_url, d.signedUrl, d.signed_url) || null,
    isLatestVersion:
      typeof d.isLatestVersion === 'boolean'
        ? d.isLatestVersion
        : typeof d.is_latest_version === 'boolean'
          ? d.is_latest_version
          : null,
    versionNumber: firstNumber(d.versionNumber, d.version_number, d.version),
    superseded:
      typeof d.superseded === 'boolean'
        ? d.superseded
        : typeof d.is_superseded === 'boolean'
          ? d.is_superseded
          : null,
    reviewedAt: firstString(d.reviewedAt, d.reviewed_at) || null,
    reviewedBy: firstString(d.reviewedBy, d.reviewed_by) || null,
    providerProfileId:
      firstString(d.providerProfileId, d.provider_profile_id, d.providerProfileID) || null,
  };
}

/** Timestamp used to pick the latest document version within a category. */
export function documentTimestamp(doc: DocumentResponse): number {
  for (const raw of [doc.createdAt, doc.uploadedAt, doc.updatedAt]) {
    if (!raw) continue;
    const t = new Date(raw).getTime();
    if (Number.isFinite(t) && t > 0) return t;
  }
  return 0;
}

/**
 * Deterministic "which document is current" comparison.
 * Priority: backend isLatestVersion flag → not superseded → newest timestamp
 * → id DESC (stable tiebreak, mirroring the backend's own ordering).
 */
export function compareDocumentRecency(a: DocumentResponse, b: DocumentResponse): number {
  const aLatest = a.isLatestVersion === true ? 1 : 0;
  const bLatest = b.isLatestVersion === true ? 1 : 0;
  if (aLatest !== bLatest) return bLatest - aLatest;

  const aSup = a.superseded === true ? 1 : 0;
  const bSup = b.superseded === true ? 1 : 0;
  if (aSup !== bSup) return aSup - bSup;

  const byTime = documentTimestamp(b) - documentTimestamp(a);
  if (byTime !== 0) return byTime;
  return b.id.localeCompare(a.id);
}

/**
 * Group documents by normalized category and keep only the current version
 * of each. Documents without a category are skipped.
 */
export function selectLatestDocuments(docs: DocumentResponse[]): Map<string, DocumentResponse> {
  const map = new Map<string, DocumentResponse[]>();
  for (const doc of docs) {
    if (!doc.category) continue;
    const list = map.get(doc.category) ?? [];
    list.push(doc);
    map.set(doc.category, list);
  }
  const result = new Map<string, DocumentResponse>();
  for (const [category, list] of map) {
    list.sort(compareDocumentRecency);
    result.set(category, list[0]);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Provider document requirements matrix
// ---------------------------------------------------------------------------

export interface DocRequirement {
  code: string;
  name: string;
  required: boolean;
  status: DocumentStatus;
  documentId: string | null;
  documentTypeId: number | null;
}

const REQ_STATUS_TOKEN: Record<string, DocumentStatus> = {
  missing: 'missing',
  pending: 'pending',
  awaiting_review: 'pending',
  in_review: 'pending',
  submitted: 'pending',
  approved: 'approved',
  valid: 'approved',
  validated: 'approved',
  active: 'approved',
  rejected: 'rejected',
  refused: 'rejected',
  declined: 'rejected',
  disabled: 'rejected',
  expired: 'expired',
};

/** Extract a requirement's display name — handles i18n objects, never "[object Object]". */
function requirementDisplayName(
  dt: Record<string, unknown> | null | undefined,
  r: Record<string, unknown>,
  code: string,
): string {
  return (
    displayText(dt?.name) ??
    displayText(dt?.name_i18n) ??
    displayText(dt?.label) ??
    displayText(r?.name) ??
    displayText(r?.label) ??
    getDocumentCategoryLabel(code) ??
    code
  );
}

/**
 * Normalize the GET /admin/providers/:id/document-requirements matrix.
 * Deduplicates by normalized code (first occurrence wins) so the UI never
 * renders the same requirement twice.
 */
export function normalizeDocumentRequirements(raw: unknown): DocRequirement[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: DocRequirement[] = [];
  for (const entry of raw) {
    const r = (entry ?? {}) as Record<string, unknown>;
    const dt = (r.documentType ?? r.document_type ?? null) as Record<string, unknown> | null;
    const code = normalizeDocumentCategory(
      displayText(dt?.code) ?? displayText(r.code) ?? displayText(r.category) ?? '',
    );
    if (!code || seen.has(code)) continue;
    seen.add(code);
    const latest = normalizeDocumentResponse(r.latestDocument ?? r.latest_document ?? r.document);
    const token = String(r.status ?? latest?.status ?? 'missing').toLowerCase();
    const status: DocumentStatus =
      REQ_STATUS_TOKEN[token] ?? (latest ? getDocumentStatus(latest) : 'missing');
    out.push({
      code,
      name: requirementDisplayName(dt, r, code),
      required: r.required === true,
      status,
      documentId: latest?.id ?? null,
      documentTypeId:
        typeof dt?.id === 'number'
          ? dt.id
          : typeof r.documentTypeId === 'number'
            ? r.documentTypeId
            : typeof r.document_type_id === 'number'
              ? r.document_type_id
              : null,
    });
  }
  return out;
}
