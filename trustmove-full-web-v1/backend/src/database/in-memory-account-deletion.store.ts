import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InMemoryPasswordResetStore } from './in-memory-password-reset.store.js';

/**
 * Development-only in-memory fallback for the account-deletion OTP/token
 * store. Uses a dedicated key prefix so deletion challenges and deletion
 * authorization tokens can never be confused with password-reset ones.
 * Never used in production (the service requires Redis there).
 */
@Injectable()
export class InMemoryAccountDeletionStore extends InMemoryPasswordResetStore {
  constructor(config: ConfigService) {
    super(config);
    this.keyPrefix = 'trustmove:account-deletion';
  }
}
