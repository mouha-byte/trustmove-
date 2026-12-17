/**
 * Reference data service — wraps the public /api/reference/* catalog endpoints.
 *
 * Contract:
 *   GET /reference/document-types -> document_types rows (active + inactive;
 *     filter client-side). Each row: { id, code, name_i18n, applies_to,
 *     required_for, active }.
 */

import { api } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';

export interface ReferenceDocumentType {
  id: number | string;
  code: string;
  name?: unknown;
  name_i18n?: unknown;
  label?: unknown;
  applies_to?: unknown;
  required_for?: string | null;
  active?: boolean;
}

export class ReferenceService {
  async documentTypes(): Promise<ReferenceDocumentType[]> {
    const rows = await api.get<unknown>(ENDPOINTS.reference.documentTypes);
    return Array.isArray(rows) ? (rows as ReferenceDocumentType[]) : [];
  }
}

export const referenceService = new ReferenceService();
