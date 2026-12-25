import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  Logger,
  UnauthorizedException,
  Req,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { BrevoWebhookService } from './brevo-webhook.service.js';
import { Public } from '../../common/guards/jwt-auth.guard.js';
import type { Request } from 'express';

@ApiTags('Webhooks')
@Controller('webhooks/brevo')
export class BrevoWebhookController {
  private readonly logger = new Logger(BrevoWebhookController.name);

  constructor(private readonly brevoWebhookService: BrevoWebhookService) {}

  // Called by Brevo, which has no TrustMove account: verifySignature() is the
  // authentication.
  @Public()
  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Handle Brevo webhook events' })
  @ApiResponse({ status: 200, description: 'Webhook processed' })
  @ApiResponse({ status: 401, description: 'Invalid signature' })
  async handleWebhook(
    @Body() body: any,
    @Req() req: Request,
  ): Promise<{ received: boolean }> {
    // Verify webhook signature
    if (!this.brevoWebhookService.verifySignature(req)) {
      this.logger.warn('Brevo webhook signature verification failed');
      throw new UnauthorizedException('Invalid signature');
    }

    try {
      await this.brevoWebhookService.processWebhook(body);
      return { received: true };
    } catch (error: any) {
      this.logger.error(`Brevo webhook processing failed: ${error.message}`);
      // Return 200 to prevent retries for processing errors
      return { received: true };
    }
  }
}
