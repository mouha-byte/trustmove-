import {
  Controller,
  Get,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiResponse,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { ActiveAccountGuard } from '../../common/guards/active-account.guard.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { ClicToPayService } from '../payments/clictopay.service.js';
import { KonnectService } from '../payments/konnect.service.js';
import { OneSignalService } from '../notifications/onesignal.service.js';
import { BrevoService } from '../email/brevo.service.js';
import { SupabaseService } from '../../database/supabase.service.js';
import { RedisService } from '../../database/redis.service.js';
import { USER_ROLES } from '../../common/auth/roles.js';

interface IntegrationHealth {
  name: string;
  status:
    | 'configured'
    | 'connected'
    | 'operational'
    | 'degraded'
    | 'not_configured'
    | 'failed';
  details?: string;
}

@ApiTags('Admin')
@ApiBearerAuth('access-token')
@Controller('admin/integrations')
@UseGuards(JwtAuthGuard, ActiveAccountGuard)
export class IntegrationsController {
  constructor(
    private konnectService: KonnectService,
    private clicToPay: ClicToPayService,
    private oneSignalService: OneSignalService,
    private brevoService: BrevoService,
    private supabase: SupabaseService,
    private redis: RedisService,
  ) {}

  @Get('health')
  @Roles(USER_ROLES.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get integration health status (admin only)' })
  @ApiResponse({ status: 200, description: 'Integration health status' })
  async getHealth(): Promise<{ integrations: IntegrationHealth[] }> {
    const health: IntegrationHealth[] = [];

    // Supabase PostgreSQL
    health.push({
      name: 'Supabase PostgreSQL',
      status: this.supabase['initialized'] ? 'operational' : 'not_configured',
      details: this.supabase['initialized']
        ? 'Connected and operational'
        : 'Not configured or placeholder credentials',
    });

    // Supabase Storage
    health.push({
      name: 'Supabase Storage',
      status: this.supabase['initialized'] ? 'operational' : 'not_configured',
      details: this.supabase['initialized']
        ? 'Connected and operational'
        : 'Not configured',
    });

    // ClicToPay
    const clicToPayReady = this.clicToPay.isConfigured();
    health.push({
      name: 'ClicToPay Payments',
      status: clicToPayReady ? 'configured' : 'not_configured',
      details: clicToPayReady
        ? 'API credentials configured'
        : 'API credentials not configured',
    });

    // Konnect
    if (this.konnectService.isConfigured()) {
      health.push({
        name: 'Konnect Payments',
        status: 'configured',
        details: 'API credentials configured',
      });
    } else {
      health.push({
        name: 'Konnect Payments',
        status: 'not_configured',
        details: 'API credentials not configured',
      });
    }

    // OneSignal
    if (this.oneSignalService.isConfigured()) {
      health.push({
        name: 'OneSignal Push Notifications',
        status: 'configured',
        details: 'API credentials configured',
      });
    } else {
      health.push({
        name: 'OneSignal Push Notifications',
        status: 'not_configured',
        details: 'API credentials not configured',
      });
    }

    // Redis (Upstash REST or TCP) - verified with a real PING, no secrets exposed
    if (this.redis.isAvailable()) {
      const redisHealth = await this.redis.healthCheck();
      health.push({
        name: 'Redis',
        status: redisHealth.healthy ? 'operational' : 'failed',
        details: redisHealth.healthy
          ? `Connected (latency ${redisHealth.latencyMs ?? '?'}ms)`
          : `Health check failed: ${redisHealth.error ?? 'unknown error'}`,
      });
    } else {
      health.push({
        name: 'Redis',
        status: 'not_configured',
        details: 'Redis client unavailable (check UPSTASH_REDIS_REST_URL/UPSTASH_REDIS_REST_TOKEN or REDIS_* settings)',
      });
    }

    // Brevo
    if (this.brevoService.isConfigured()) {
      health.push({
        name: 'Brevo Email',
        status: 'configured',
        details: 'API credentials configured',
      });
    } else {
      health.push({
        name: 'Brevo Email',
        status: 'not_configured',
        details: 'API credentials not configured',
      });
    }

    return { integrations: health };
  }
}
