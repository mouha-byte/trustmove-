/**
 * User service — wraps /api/users endpoints.
 *
 * Contract:
 *   GET    /users/me                 -> AuthUser (Bearer, ActiveAccountGuard)
 *   PATCH  /users/me                 -> AuthUser  { firstName, lastName, phone, preferredLanguage }
 *   GET    /users                    -> AuthUser[]  (SUPER_ADMIN/RESPONSABLE_OPERATIONS)
 *   GET    /users/:id                -> AuthUser
 *   PATCH  /users/:id/status         -> { status }  (SUPER_ADMIN)
 *   PATCH  /users/me/provider-profile -> { company, operations, zones, services } (TRANSITAIRE)
 *   GET    /users/provider/me/validate -> { user } (TRANSITAIRE approved)
 */

import { api, invalidateGetCache } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import type { AuthUser } from '../api/api.types';
import type { UpdateMeInput, UpdateProviderProfileInput } from '../api/api.types';

export class UserService {
  async me(): Promise<AuthUser> {
    return api.get<AuthUser>(ENDPOINTS.users.me);
  }

  async updateMe(input: UpdateMeInput): Promise<AuthUser> {
    return api.patch<AuthUser>(ENDPOINTS.users.updateMe, input);
  }

  async list(): Promise<AuthUser[]> {
    return api.get<AuthUser[]>(ENDPOINTS.users.list);
  }

  async byId(id: string): Promise<AuthUser> {
    // Never fire a request with a missing/empty id — the backend rejects
    // malformed ids and the call can only fail.
    if (!id) {
      return Promise.reject(new Error('Identifiant utilisateur manquant.'));
    }
    return api.get<AuthUser>(ENDPOINTS.users.byId(id));
  }

  async updateStatus(id: string, status: 'PENDING' | 'APPROVED' | 'SUSPENDED'): Promise<AuthUser> {
    const result = await api.patch<AuthUser>(ENDPOINTS.users.updateStatus(id), { status });
    invalidateGetCache(/^(users|admin)/);
    return result;
  }

  async unlock(id: string): Promise<void> {
    await api.post(ENDPOINTS.admin.unlockUser(id), {});
  }

  async setPassword(id: string, password: string): Promise<void> {
    await api.post(ENDPOINTS.admin.setUserPassword(id), { password });
  }

  async updateProviderProfile(input: UpdateProviderProfileInput): Promise<AuthUser> {
    const result = await api.patch<AuthUser>(ENDPOINTS.users.providerProfile, input);
    invalidateGetCache(/^(users|admin)/);
    return result;
  }

  async validateProvider(): Promise<{ user: AuthUser }> {
    return api.get<{ user: AuthUser }>(ENDPOINTS.users.validateProvider);
  }
}

export const userService = new UserService();
