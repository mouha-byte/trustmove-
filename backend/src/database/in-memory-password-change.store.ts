import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InMemoryPasswordResetStore } from './in-memory-password-reset.store.js';

/**
 * Development-only in-memory fallback for the authenticated
 * password-change OTP/token store. Uses a dedicated key prefix so
 * password-change credentials can never be confused with password-reset,
 * account-deletion, email-change or registration credentials.
 * Never used in production (the service requires Redis there).
 */
@Injectable()
export class InMemoryPasswordChangeStore extends InMemoryPasswordResetStore {
  constructor(config: ConfigService) {
    super(config);
    this.keyPrefix = 'trustmove:password-change';
  }
}
