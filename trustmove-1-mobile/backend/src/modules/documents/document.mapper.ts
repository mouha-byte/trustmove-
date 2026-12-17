/**
 * Shared provider/request/offer document response mapper.
 *
 * Every document read path (upload response, context lists, single-doc
 * fetch, admin lists, embedded profile documents) must return the same
 * shape so clients never have to handle raw snake_case rows on some
 * endpoints and normalized objects on others.
 *
 * The mapper is pure: callers resolve `document_types` rows separately
 * (batched) and pass them in via `typesById`.
 */

export interface DocumentTypeInfo {
  id: number;
  code?: string | null;
  name?: unknown;
  name_i18n?: unknown;
  [key: string]: unknown;
}

export function toDocumentTypeInfo(dt: DocumentTypeInfo | null | undefined) {
  if (!dt) return null;
  return {
    id: dt.id,
    code: dt.code ?? null,
    name: dt.name_i18n ?? dt.name ?? null,
    name_i18n: dt.name_i18n ?? null,
  };
}

const VERIFIED = new Set(['approved', 'validated']);

function firstNonNull(...values: unknown[]) {
  for (const v of values) {
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return null;
}

/**
 * Normalize a single document row. Raw snake_case columns are preserved
 * (spread first) so existing consumers keep working; the camelCase /
 * nested fields the mobile app and admin UI expect are added on top.
 */
export function toDocumentResponse(
  doc: any,
  docType?: DocumentTypeInfo | null,
  extra?: { isLatestVersion?: boolean; versionNumber?: number },
) {
  if (!doc || typeof doc !== 'object') return doc;
  const typeInfo = toDocumentTypeInfo(docType ?? null);
  const verificationStatus = firstNonNull(
    doc.verification_status,
    doc.verificationStatus,
  ) as string | null;
  const status = String(verificationStatus ?? '').toLowerCase();
  const fileName = firstNonNull(doc.file_name, doc.original_name);
  const createdAt = firstNonNull(doc.created_at, doc.createdAt, doc.uploadedAt);

  return {
    ...doc,
    id: doc.id,
    documentId: doc.id ?? doc.documentId ?? null,
    documentTypeId: firstNonNull(
      doc.document_type_id,
      doc.documentTypeId,
    ),
    category:
      typeInfo?.code ?? doc.category ?? doc.description ?? null,
    documentType: typeInfo,
    fileName,
    originalName: doc.originalName ?? fileName,
    filePath: firstNonNull(doc.file_path, doc.filePath),
    size: firstNonNull(doc.file_size, doc.size),
    mimeType: firstNonNull(doc.mime_type, doc.mimeType),
    status: verificationStatus,
    verificationStatus,
    isValid: doc.isValid ?? VERIFIED.has(status),
    uploadedAt: createdAt,
    createdAt,
    updatedAt: firstNonNull(doc.updated_at, doc.updatedAt),
    reviewedAt: firstNonNull(doc.reviewed_at, doc.reviewedAt),
    reviewedBy: firstNonNull(doc.reviewed_by, doc.reviewedBy),
    rejectionReason: firstNonNull(
      doc.verification_reason,
      doc.rejectionReason,
      doc.reason,
    ),
    ...(extra?.isLatestVersion !== undefined
      ? {
          isLatestVersion: extra.isLatestVersion,
          versionNumber: extra.versionNumber ?? null,
          superseded: !extra.isLatestVersion,
        }
      : {}),
  };
}

interface DocumentTypeQueryable {
  findMany(
    table: string,
    options?: Record<string, any>,
  ): Promise<{ data: any[] }>;
}

/**
 * Resolve document_types rows for a set of ids in ONE batched query.
 * Returns a Map keyed by numeric id; missing/failed lookups degrade to an
 * empty map so callers can still return documents with `documentType: null`.
 */
export async function loadDocumentTypes(
  supabase: DocumentTypeQueryable,
  ids: Iterable<number | string | null | undefined>,
): Promise<Map<number, DocumentTypeInfo>> {
  const numericIds = [
    ...new Set(
      [...ids]
        .map((v) => Number(v))
        .filter((v) => Number.isFinite(v)),
    ),
  ];
  const map = new Map<number, DocumentTypeInfo>();
  if (!numericIds.length) return map;
  try {
    const res = await supabase.findMany('document_types', {
      filter: { id: { in: numericIds } },
      pageSize: 500,
    });
    for (const row of res?.data ?? []) {
      if (row?.id != null) map.set(Number(row.id), row as DocumentTypeInfo);
    }
  } catch {
    // Type enrichment is best-effort: never fail a document listing
    // because the reference lookup failed.
  }
  return map;
}

export function collectDocumentTypeIds(docs: any[]): number[] {
  return [
    ...new Set(
      (docs ?? [])
        .map((d) => Number(d?.document_type_id ?? d?.documentTypeId))
        .filter((v) => Number.isFinite(v)),
    ),
  ];
}

/**
 * Batch-normalize a list of document rows. Sorts by created_at DESC
 * (stable, deterministic) and — for provider_documents rows — marks each
 * document with `isLatestVersion`/`versionNumber` per
 * (provider_profile_id, document_type_id) group so clients can always
 * identify the current version of a required document. Old versions are
 * preserved; nothing is deleted or hidden.
 */
export function toDocumentList(
  docs: any[],
  typesById?: Map<number, DocumentTypeInfo> | Record<number, DocumentTypeInfo>,
) {
  if (!Array.isArray(docs) || !docs.length) return [];

  const typeFor = (doc: any): DocumentTypeInfo | null => {
    const id = doc?.document_type_id ?? doc?.documentTypeId;
    if (id == null || !typesById) return null;
    if (typesById instanceof Map) return typesById.get(Number(id)) ?? null;
    return (typesById as Record<number, DocumentTypeInfo>)[Number(id)] ?? null;
  };

  const createdOf = (d: any) => String(d?.created_at ?? d?.createdAt ?? '');
  const idOf = (d: any) => String(d?.id ?? d?.documentId ?? '');
  const sorted = [...docs].sort((a, b) => {
    const byDate = createdOf(b).localeCompare(createdOf(a));
    // Stable tiebreak: identical timestamps order by id DESC so the
    // "latest version" is deterministic.
    return byDate !== 0 ? byDate : idOf(b).localeCompare(idOf(a));
  });

  // Version numbering per provider profile + document type. Rows arrive
  // newest-first, so the first row seen in each group is version 1.
  const versionCounters = new Map<string, number>();
  return sorted.map((doc) => {
    const isProviderVersioned =
      doc?.provider_profile_id != null && doc?.document_type_id != null;
    let extra: { isLatestVersion: boolean; versionNumber: number } | undefined;
    if (isProviderVersioned) {
      const key = `${doc.provider_profile_id}|${doc.document_type_id}`;
      const n = (versionCounters.get(key) ?? 0) + 1;
      versionCounters.set(key, n);
      extra = { isLatestVersion: n === 1, versionNumber: n };
    }
    return toDocumentResponse(doc, typeFor(doc), extra);
  });
}
