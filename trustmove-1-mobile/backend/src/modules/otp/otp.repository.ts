import { Injectable, Logger } from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';
import type {
  OtpVerification,
  OtpPurpose,
  OtpChannel,
} from './interfaces/otp.interface.js';

@Injectable()
export class OtpRepository {
  private readonly logger = new Logger(OtpRepository.name);
  private readonly tableName = 'otp_verifications';

  constructor(private supabase: SupabaseService) {}

  /**
   * Find the most recent active OTP for a recipient and purpose.
   */
  async findActiveOtp(
    recipient: string,
    purpose: OtpPurpose,
  ): Promise<OtpVerification | null> {
    const now = new Date().toISOString();
    const { data, error } = await this.supabase.client
      .from(this.tableName)
      .select('*')
      .eq('recipient', recipient)
      .eq('purpose', purpose)
      .is('consumed_at', null)
      .gt('expires_at', now)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error || !data) {
      return null;
    }

    return data as OtpVerification;
  }

  /**
   * Find OTP by ID.
   */
  async findById(id: string): Promise<OtpVerification | null> {
    const result = await this.supabase.findOne(this.tableName, { id });
    return result as OtpVerification | null;
  }

  /**
   * Create a new OTP record.
   */
  async create(params: {
    recipient: string;
    purpose: OtpPurpose;
    channel: OtpChannel;
    codeHash: string;
    expiresAt: string;
    maxAttempts: number;
  }): Promise<OtpVerification> {
    const record = await this.supabase.insert(this.tableName, {
      recipient: params.recipient,
      purpose: params.purpose,
      channel: params.channel,
      code_hash: params.codeHash,
      expires_at: params.expiresAt,
      attempts: 0,
      max_attempts: params.maxAttempts,
      consumed_at: null,
    });
    return record as OtpVerification;
  }

  /**
   * Increment attempt count for an OTP.
   */
  async incrementAttempts(id: string): Promise<void> {
    const otp = await this.findById(id);
    if (!otp) {
      return;
    }
    await this.supabase.update(
      this.tableName,
      { id },
      {
        attempts: otp.attempts + 1,
      },
    );
  }

  /**
   * Mark OTP as consumed (verified successfully).
   */
  async markConsumed(id: string): Promise<void> {
    await this.supabase.update(
      this.tableName,
      { id },
      {
        consumed_at: new Date().toISOString(),
      },
    );
  }

  /**
   * Invalidate all previous active OTPs for a recipient and purpose.
   */
  async invalidatePrevious(
    recipient: string,
    purpose: OtpPurpose,
  ): Promise<void> {
    const now = new Date().toISOString();
    // Mark previous OTPs as consumed to prevent reuse
    await this.supabase.client
      .from(this.tableName)
      .update({ consumed_at: now })
      .eq('recipient', recipient)
      .eq('purpose', purpose)
      .is('consumed_at', null)
      .gt('expires_at', now);
  }

  /**
   * Count OTP requests for a recipient within a time window (rate limiting).
   */
  async countRecentRequests(
    recipient: string,
    windowMinutes: number,
  ): Promise<number> {
    const windowStart = new Date(
      Date.now() - windowMinutes * 60 * 1000,
    ).toISOString();
    const { data, error } = await this.supabase.client
      .from(this.tableName)
      .select('id', { count: 'exact', head: true })
      .eq('recipient', recipient)
      .gte('created_at', windowStart);

    if (error) {
      this.logger.error(`countRecentRequests failed: ${error.message}`);
      return 0;
    }

    return data?.length ?? 0;
  }

  /**
   * Delete expired OTP records (cleanup job).
   */
  async deleteExpired(): Promise<number> {
    const now = new Date().toISOString();
    // Note: PostgREST does not support DELETE with filters directly through the service
    // This would require a direct client call or a Supabase RPC function
    // For now, this is a placeholder for future implementation
    this.logger.warn('deleteExpired not implemented - requires Supabase RPC');
    return 0;
  }
}
