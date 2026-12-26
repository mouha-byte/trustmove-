/**
 * Admin service — wraps /api/admin endpoints (SUPER_ADMIN / RESPONSABLE_OPERATIONS).
 *
 * Contract:
 *   GET    /admin/settings                    -> settings
 *   PATCH  /admin/settings                    -> { key, value, description? }
 *   POST   /admin/documents/validate          -> { userId, documentType, status, notes? }
 *   POST   /admin/providers/verification      -> { userId, status: APPROVED|REJECTED|PENDING, reason? }
 *   GET    /admin/integrations/health         -> health status
 */

import { api, invalidateGetCache } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import type { PaginatedResponse, UpdateSettingInput, DecideProviderVerificationInput, ValidateDocumentInput } from '../api/api.types';

export interface AdminDashboardData {
  users: any[];
  requests: any[];
  offers: any[];
  payments: any[];
  notifications: any[];
  serverTimestamp?: string;
}

export type AuditLogPage = PaginatedResponse<{
  id: string;
  action: string;
  created_at: string;
  user_name: string | null;
  user_email: string | null;
  user_role: string | null;
}>;

export class AdminService {
  async auditLogs(page: number): Promise<AuditLogPage> {
    invalidateGetCache(/^admin\/audit-logs/);
    return api.get<AuditLogPage>(`${ENDPOINTS.admin.auditLogs}?page=${page}&pageSize=50`);
  }

  async dashboard(): Promise<AdminDashboardData> {
    return api.get<AdminDashboardData>(ENDPOINTS.admin.dashboard);
  }

  async listSettings(): Promise<unknown[]> {
    return api.get<unknown[]>(ENDPOINTS.admin.settings);
  }

  async updateSetting(input: UpdateSettingInput): Promise<unknown> {
    return api.patch<unknown>(ENDPOINTS.admin.updateSetting, input);
  }

  async validateDocument(input: ValidateDocumentInput): Promise<unknown> {
    const result = await api.post<unknown>(ENDPOINTS.admin.validateDocument, input);
    invalidateGetCache(/^(users|documents|admin)/);
    return result;
  }

  /** All document versions for a provider profile (admin). */
  async providerDocuments(providerProfileId: string): Promise<unknown[]> {
    return api.get<unknown[]>(ENDPOINTS.admin.providerDocuments(providerProfileId));
  }

  /** Per-document-type requirements matrix (admin). */
  async providerDocumentRequirements(providerProfileId: string): Promise<unknown> {
    return api.get<unknown>(ENDPOINTS.admin.providerDocumentRequirements(providerProfileId));
  }

  async decideProviderVerification(input: DecideProviderVerificationInput): Promise<unknown> {
    const result = await api.post<unknown>(ENDPOINTS.admin.decideProviderVerification, input);
    invalidateGetCache(/^(users|admin)/);
    return result;
  }

  async integrationsHealth(): Promise<unknown> {
    return api.get<unknown>(ENDPOINTS.admin.integrationsHealth);
  }
}

export const adminService = new AdminService();
