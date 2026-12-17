import { Module } from '@nestjs/common';
import { RequestMatchingService } from './request-matching.service.js';
import { EmailModule } from '../email/email.module.js';

/**
 * Smart request → Transitaire matching and branded opportunity emails.
 * Listens for `transit.request.submitted` events emitted by TransitsService.
 */
@Module({
  imports: [EmailModule],
  providers: [RequestMatchingService],
})
export class MatchingModule {}
