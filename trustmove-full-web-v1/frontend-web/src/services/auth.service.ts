/**
 * Authentication service — wraps the real backend /api/auth endpoints.
 *
 * Contract (verified against Swagger + source):
 *   POST /auth/register/client   RegisterClientDto  -> TokenResponse
 *   POST /auth/register/provider RegisterProviderDto -> TokenResponse
 *   POST /auth/login             LoginDto           -> TokenResponse
 *   POST /auth/refresh           RefreshDto         -> TokenResponse  (cookie refresh_token)
 *   POST /auth/logout            LogoutDto          -> { success, message }
 *   GET  /auth/me                                  -> AuthUser        (Bearer)
 *   POST /auth/forgot-password   ForgotPasswordOtpDto
 *   POST /auth/verify-reset-otp    VerifyResetOtpDto  -> { resetToken, expiresIn }
 *   POST /auth/resend-reset-otp  ResendResetOtpDto
 *   POST /auth/reset-password    ResetPasswordDto
 *
 * Token management: access_token stored in localStorage; refresh_token
 * stored in localStorage AND set as HttpOnly cookie by the backend.
 */

import { api, setSession, clearSession, getRefreshToken, getAccessToken, TokenResponse, AuthUser } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import type {
  RegisterClientInput,
  RegisterProviderInput,
  LoginCredentials,
  ForgotPasswordInput,
  VerifyResetOtpInput,
  ResendResetOtpInput,
  ResetPasswordInput,
  LogoutInput,
} from '../api/api.types';

export class AuthService {
  async registerClient(input: RegisterClientInput): Promise<TokenResponse> {
    return api.post<TokenResponse>(ENDPOINTS.auth.registerClient, input);
  }

  async registerProvider(input: RegisterProviderInput): Promise<TokenResponse> {
    return api.post<TokenResponse>(ENDPOINTS.auth.registerProvider, input);
  }

  async login(input: LoginCredentials): Promise<TokenResponse> {
    const tokens = await api.post<TokenResponse>(ENDPOINTS.auth.login, input);
    setSession(tokens);
    return tokens;
  }

  async refresh(): Promise<TokenResponse | null> {
    const refreshToken = getRefreshToken();
    if (!refreshToken) return null;
    try {
      const tokens = await api.post<TokenResponse>(ENDPOINTS.auth.refresh, {
        refreshToken,
      });
      setSession(tokens);
      return tokens;
    } catch {
      clearSession();
      return null;
    }
  }

  async logout(input: LogoutInput): Promise<void> {
    try {
      await api.post(ENDPOINTS.auth.logout, input);
    } finally {
      clearSession();
    }
  }

  async me(): Promise<AuthUser> {
    // Session state is security-sensitive and changes on role/status updates:
    // never serve a cached profile from a previous request or another tab.
    return api.get<AuthUser>(ENDPOINTS.auth.me, { cache: false });
  }

  async forgotPassword(input: ForgotPasswordInput): Promise<void> {
    await api.post(ENDPOINTS.auth.forgotPassword, input);
  }

  async verifyResetOtp(input: VerifyResetOtpInput): Promise<{ resetToken: string; expiresIn: number }> {
    return api.post<{ resetToken: string; expiresIn: number }>(ENDPOINTS.auth.verifyResetOtp, input);
  }

  async resendResetOtp(input: ResendResetOtpInput): Promise<void> {
    await api.post(ENDPOINTS.auth.resendResetOtp, input);
  }

  async resetPassword(input: ResetPasswordInput): Promise<void> {
    await api.post(ENDPOINTS.auth.resetPassword, input);
  }

  hasToken(): boolean {
    return !!getAccessToken();
  }

  clear(): void {
    clearSession();
  }
}

export const authService = new AuthService();
export type { AuthUser, TokenResponse };
