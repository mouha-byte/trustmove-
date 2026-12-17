/**
 * Document service — wraps /api/documents endpoints (multipart upload).
 *
 * Contract:
 *   POST   /documents/upload       -> DocumentResponse  (multipart: file + DocumentCategoryDto)
 *   GET    /documents/request?requestType&requestId -> DocumentResponse[]
 *   GET    /documents?context=provider[&providerProfileId] -> DocumentResponse[]
 *   GET    /documents/:id          -> DocumentResponse
 *   DELETE /documents/:id          -> 204
 *   GET    /documents/:id/download -> { signedUrl }
 *   PATCH  /documents/:id/verify   -> per-document review decision
 */

import { api, invalidateGetCache } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import type { DocumentResponse, DocumentCategoryInput } from '../api/api.types';

export class DocumentService {
  async upload(file: File, input: DocumentCategoryInput): Promise<DocumentResponse> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('category', input.category);
    if (input.requestType) formData.append('requestType', input.requestType);
    if (input.requestId) formData.append('requestId', input.requestId);
    if (input.offerId) formData.append('offerId', input.offerId);
    // Do NOT set Content-Type manually: axios/browser sets the multipart boundary.
    const result = await api.post<DocumentResponse>(ENDPOINTS.documents.upload, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    // Documents are embedded in user payloads (users/me, users/:id) and in
    // admin provider endpoints — drop stale GETs.
    invalidateGetCache(/^(users|documents|admin)/);
    return result;
  }

  async byRequest(requestType: 'TRANSIT', requestId: string): Promise<DocumentResponse[]> {
    return api.get<DocumentResponse[]>(
      `${ENDPOINTS.documents.byRequest}?requestType=${encodeURIComponent(requestType)}&requestId=${encodeURIComponent(requestId)}`,
    );
  }

  /**
   * Provider-scoped document list (all versions, enriched contract).
   * TRANSITAIRE callers may omit providerProfileId — the backend resolves
   * their own profile. Admins must pass the provider profile UUID.
   */
  async byProvider(providerProfileId?: string): Promise<DocumentResponse[]> {
    const qs = `context=provider${providerProfileId ? `&providerProfileId=${encodeURIComponent(providerProfileId)}` : ''}`;
    return api.get<DocumentResponse[]>(`${ENDPOINTS.documents.byProvider}?${qs}`);
  }

  async byId(id: string): Promise<DocumentResponse> {
    return api.get<DocumentResponse>(ENDPOINTS.documents.byId(id));
  }

  async remove(id: string): Promise<void> {
    await api.delete(ENDPOINTS.documents.remove(id));
    invalidateGetCache(/^(users|documents|admin)/);
  }

  /**
   * Per-document review decision (ADMIN).
   * PATCH /documents/:id/verify — targets the exact document row, unlike the
   * category-level POST /admin/documents/validate.
   */
  async verify(
    id: string,
    input: { status: 'approved' | 'rejected' | 'expired' | 'pending'; reason?: string },
  ): Promise<unknown> {
    const result = await api.patch<unknown>(ENDPOINTS.documents.verify(id), input);
    invalidateGetCache(/^(users|documents|admin)/);
    return result;
  }

  async download(id: string): Promise<{ url: string; fileName: string; mimeType: string; expiresIn: number }> {
    return api.get<{ url: string; fileName: string; mimeType: string; expiresIn: number }>(ENDPOINTS.documents.download(id));
  }
}

export const documentService = new DocumentService();
