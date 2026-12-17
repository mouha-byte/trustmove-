import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InMemoryPasswordResetStore } from './in-memory-password-reset.store.js';

/**
 * Development-only in-memory fallback for the email-change OTP store.
 * Uses a dedicated key prefix so email-change challenges can never be
 * confused with password-reset, account-deletion or registration OTPs.
 * Never used in production (the service requires Redis there).
 */
@Injectable()
export class InMemoryEmailChangeStore extends InMemoryPasswordResetStore {
  constructor(config: ConfigService) {
    super(config);
    this.keyPrefix = 'trustmove:email-change';
  }
}
