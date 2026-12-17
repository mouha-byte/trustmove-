import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes, createHash } from 'crypto';
import { SupabaseService } from '../../database/supabase.service.js';
import { EmailService } from '../email/email.service.js';
import { EmailTemplateKey } from '../email/email.types.js';
import { OtpService } from '../otp/otp.service.js';
import { OtpChannel, OtpPurpose } from '../otp/interfaces/otp.interface.js';
import { hashPassword } from '../../common/utils/password.js';

const TOKEN_LENGTH = 32;
const DEFAULT_EXPIRY_MINUTES = 15;

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private config: ConfigService,
    private supabase: SupabaseService,
    private emailService: EmailService,
    private otpService: OtpService,
  ) {}

  private get tokenExpiryMinutes(): number {
    return this.config.get<number>(
      'brevo.resetTokenExpiryMinutes',
      DEFAULT_EXPIRY_MINUTES,
    );
  }

  private get frontendUrl(): string {
    return this.config.get<string>('brevo.frontendUrl', '');
  }

  private generateToken(): string {
    return randomBytes(TOKEN_LENGTH).toString('hex');
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private buildResetUrl(token: string): string {
    const baseUrl = this.frontendUrl || 'http://localhost:4200';
    return `${baseUrl}/reset-password?token=${token}`;
  }

  /**
   * Request password reset - sends OTP to email.
   * Uses the OTP system for secure, rate-limited delivery.
   */
  async requestPasswordReset(
    email: string,
    language = 'fr',
  ): Promise<{ success: boolean; message: string }> {
    // Normalize email
    const normalizedEmail = email.trim().toLowerCase();

    // Find user (but don't reveal if exists)
    const { data: user } = await this.supabase.client
      .from('User')
      .select('id, email, status, locale')
      .eq('normalizedEmail', normalizedEmail)
      .maybeSingle();

    // Always return generic success message to prevent enumeration
    const response = {
      success: true,
      message: 'Si ce compte existe, un code de réinitialisation a été envoyé.',
    };

    if (!user || user.status === 'DISABLED') {
      this.logger.log(
        `Password reset requested for non-existent or disabled account: ${normalizedEmail}`,
      );
      return response;
    }

    // Send OTP via the OTP service (uses email OTP provider with Brevo)
    try {
      await this.otpService.sendOtp({
        recipient: normalizedEmail,
        channel: OtpChannel.EMAIL,
        purpose: OtpPurpose.PASSWORD_RECOVERY,
        userId: user.id,
      });
    } catch (error) {
      // OTP service handles rate limiting internally
      this.logger.error(
        `Failed to send password reset OTP: ${(error as Error).message}`,
      );
      throw error;
    }

    // Also create a database token for the reset link (alternative to OTP)
    await this.createResetToken(user.id, user.email);

    this.logger.log(`Password reset OTP sent to ${normalizedEmail}`);
    return response;
  }

  /**
   * Create a database-stored reset token (for link-based reset).
   */
  private async createResetToken(userId: string, email: string): Promise<void> {
    const token = this.generateToken();
    const tokenHash = this.hashToken(token);
    const expiresAt = new Date(
      Date.now() + this.tokenExpiryMinutes * 60 * 1000,
    ).toISOString();

    // Invalidate previous tokens
    await this.supabase.client
      .from('password_reset_tokens')
      .update({ consumed_at: new Date().toISOString() })
      .eq('user_id', userId)
      .is('consumed_at', null)
      .gt('expires_at', new Date().toISOString());

    // Insert new token
    await this.supabase.client.from('password_reset_tokens').insert({
      user_id: userId,
      email,
      token_hash: tokenHash,
      expires_at: expiresAt,
    });
  }

  /**
   * Verify OTP and return a reset token for password change.
   * This combines OTP verification with token issuance.
   */
  async verifyOtpAndGetResetToken(
    email: string,
    otp: string,
  ): Promise<{ resetToken: string }> {
    const normalizedEmail = email.trim().toLowerCase();

    // Verify OTP
    await this.otpService.verifyOtp({
      recipient: normalizedEmail,
      code: otp,
      purpose: OtpPurpose.PASSWORD_RECOVERY,
    });

    // Find user
    const { data: user } = await this.supabase.client
      .from('User')
      .select('id, email')
      .eq('normalizedEmail', normalizedEmail)
      .maybeSingle();

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable');
    }

    // Generate a short-lived reset token for the actual password change
    const resetToken = this.generateToken();
    const tokenHash = this.hashToken(resetToken);
    const expiresAt = new Date(
      Date.now() + this.tokenExpiryMinutes * 60 * 1000,
    ).toISOString();

    // Store reset token
    await this.supabase.client.from('password_reset_tokens').insert({
      user_id: user.id,
      email: user.email,
      token_hash: tokenHash,
      expires_at: expiresAt,
    });

    this.logger.log(
      `Password reset token issued for user ${user.id} after OTP verification`,
    );
    return { resetToken };
  }

  /**
   * Reset password using token from email link.
   */
  async resetPasswordWithToken(
    token: string,
    newPassword: string,
    language = 'fr',
  ): Promise<{ success: boolean; message: string }> {
    const tokenHash = this.hashToken(token);

    // Find valid token
    const { data: tokenRecord, error } = await this.supabase.client
      .from('password_reset_tokens')
      .select('*')
      .eq('token_hash', tokenHash)
      .is('consumed_at', null)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle();

    if (error || !tokenRecord) {
      throw new ForbiddenException(
        'Jeton de réinitialisation invalide ou expiré',
      );
    }

    // Validate password policy
    this.validatePassword(newPassword);

    // Hash new password
    const passwordHash = await hashPassword(newPassword, {
      memoryCost: this.config.get<number>('auth.argon2MemoryCost', 65536),
      timeCost: this.config.get<number>('auth.argon2TimeCost', 3),
      parallelism: this.config.get<number>('auth.argon2Parallelism', 4),
    });

    // Update password and consume token
    await this.supabase.client
      .from('User')
      .update({
        password_hash: passwordHash,
        failed_logins: 0,
        locked_until: null,
        updatedAt: new Date().toISOString(),
      })
      .eq('id', tokenRecord.user_id);

    // Mark token as consumed
    await this.supabase.client
      .from('password_reset_tokens')
      .update({ consumed_at: new Date().toISOString() })
      .eq('id', tokenRecord.id);

    // Revoke all sessions
    await this.supabase.client
      .from('Session')
      .update({ revoked_at: new Date().toISOString() })
      .eq('user_id', tokenRecord.user_id)
      .is('revoked_at', null);

    // Send confirmation email
    await this.emailService.sendBusinessEmail({
      to: tokenRecord.email,
      templateKey: EmailTemplateKey.PASSWORD_CHANGED,
      language,
      userId: tokenRecord.user_id,
      relatedEntityType: 'password_reset',
    });

    this.logger.log(`Password reset completed for user ${tokenRecord.user_id}`);
    return {
      success: true,
      message:
        'Mot de passe réinitialisé avec succès. Veuillez vous reconnecter.',
    };
  }

  /**
   * Reset password using OTP directly (without intermediate token).
   */
  async resetPasswordWithOtp(
    email: string,
    otp: string,
    newPassword: string,
    language = 'fr',
  ): Promise<{ success: boolean; message: string }> {
    const normalizedEmail = email.trim().toLowerCase();

    // Verify OTP
    await this.otpService.verifyOtp({
      recipient: normalizedEmail,
      code: otp,
      purpose: OtpPurpose.PASSWORD_RECOVERY,
    });

    // Find user
    const { data: user } = await this.supabase.client
      .from('User')
      .select('id, email')
      .eq('normalizedEmail', normalizedEmail)
      .maybeSingle();

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable');
    }

    // Validate password policy
    this.validatePassword(newPassword);

    // Hash new password
    const passwordHash = await hashPassword(newPassword, {
      memoryCost: this.config.get<number>('auth.argon2MemoryCost', 65536),
      timeCost: this.config.get<number>('auth.argon2TimeCost', 3),
      parallelism: this.config.get<number>('auth.argon2Parallelism', 4),
    });

    // Update password
    await this.supabase.client
      .from('User')
      .update({
        password_hash: passwordHash,
        failed_logins: 0,
        locked_until: null,
        updatedAt: new Date().toISOString(),
      })
      .eq('id', user.id);

    // Revoke all sessions
    await this.supabase.client
      .from('Session')
      .update({ revoked_at: new Date().toISOString() })
      .eq('user_id', user.id)
      .is('revoked_at', null);

    // Send confirmation email
    await this.emailService.sendBusinessEmail({
      to: user.email,
      templateKey: EmailTemplateKey.PASSWORD_CHANGED,
      language,
      userId: user.id,
      relatedEntityType: 'password_reset',
    });

    this.logger.log(`Password reset completed via OTP for user ${user.id}`);
    return {
      success: true,
      message:
        'Mot de passe réinitialisé avec succès. Veuillez vous reconnecter.',
    };
  }

  private validatePassword(password: string): void {
    if (password.length < 8) {
      throw new BadRequestException(
        'Le mot de passe doit contenir au moins 8 caractères',
      );
    }
    if (!/[A-Za-z]/.test(password)) {
      throw new BadRequestException(
        'Le mot de passe doit contenir au moins une lettre',
      );
    }
    if (!/[0-9]/.test(password)) {
      throw new BadRequestException(
        'Le mot de passe doit contenir au moins un chiffre',
      );
    }
  }
}
