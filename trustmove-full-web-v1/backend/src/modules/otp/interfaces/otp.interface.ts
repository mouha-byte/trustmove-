export enum OtpPurpose {
  REGISTRATION = 'REGISTRATION',
  EMAIL_VERIFICATION = 'EMAIL_VERIFICATION',
  PHONE_VERIFICATION = 'PHONE_VERIFICATION',
  PASSWORD_RECOVERY = 'PASSWORD_RECOVERY',
  SENSITIVE_ACTION = 'SENSITIVE_ACTION',
}

export enum OtpChannel {
  EMAIL = 'EMAIL',
  SMS = 'SMS',
}

export interface OtpVerification {
  id: string;
  recipient: string;
  purpose: OtpPurpose;
  channel: OtpChannel;
  codeHash: string;
  expiresAt: string;
  attempts: number;
  maxAttempts: number;
  consumedAt: string | null;
  createdAt: string;
  /** Account the OTP was issued for, when known (registration flows). */
  userId?: string;
}

export interface SendOtpParams {
  recipient: string;
  channel: OtpChannel;
  purpose: OtpPurpose;
  userId?: string;
  language?: string;
}

export interface VerifyOtpParams {
  recipient: string;
  code: string;
  purpose: OtpPurpose;
}

export interface OtpDeliveryResult {
  success: boolean;
  error?: string;
}
