import { apiPost } from './http';


export interface DeletionChallenge {
  challengeId: string;
  /** Seconds until the OTP expires (backend-provided). */
  expiresIn: number;
}

export interface DeletionAuthorization {
  deletionToken: string;
  /** Seconds until the deletion token expires (backend-provided). */
  expiresIn: number;
}

export async function requestAccountDeletionOtp(): Promise<DeletionChallenge> {
  const res = await apiPost<DeletionChallenge>('/auth/account-deletion/request-otp', {}, {});
  return res;
}

export async function verifyAccountDeletionOtp(challengeId: string, otp: string): Promise<DeletionAuthorization> {
  return apiPost<DeletionAuthorization>('/auth/account-deletion/verify-otp', { challengeId, otp }, {});
}

export async function confirmAccountDeletion(deletionToken: string): Promise<{ success: boolean; message: string }> {
  return apiPost<{ success: boolean; message: string }>('/auth/account-deletion/confirm', { deletionToken }, {});
}
