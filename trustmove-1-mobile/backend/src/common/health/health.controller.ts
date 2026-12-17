import { Controller, Get, HttpCode, HttpStatus, Inject } from '@nestjs/common';
import { Public } from '../guards/jwt-auth.guard.js';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { SupabaseService } from '../../database/supabase.service.js';
import { RedisService } from '../../database/redis.service.js';
import { PasswordResetRedisService } from '../../database/redis.module.js';
import { ConfigService } from '@nestjs/config';
import { withTimeout } from '../../database/redis-client.js';

/** Health probes must answer fast: a stalled dependency reports unhealthy
 *  instead of hanging the endpoint (and any platform health check). */
const PROBE_TIMEOUT_MS = 3000;

interface HealthCheckResult {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
  services: {
    api: {
      status: 'healthy';
      version: string;
      environment?: string;
    };
    database: {
      status: 'healthy' | 'unhealthy';
      latencyMs?: number;
      error?: string;
    };
    redis: {
      status: 'healthy' | 'unhealthy' | 'disabled';
      latencyMs?: number;
      error?: string;
    };
    redisPasswordReset: {
      status: 'healthy' | 'unhealthy' | 'disabled';
      latencyMs?: number;
      error?: string;
    };
  };
}

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private supabase: SupabaseService,
    private redis: RedisService,
    @Inject('REDIS_PASSWORD_RESET_SERVICE')
    private passwordResetRedis: PasswordResetRedisService,
    private config: ConfigService,
  ) {}

  @Get()
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Health check endpoint',
    description: 'Returns the health status of all critical services',
  })
  @ApiResponse({ status: 200, description: 'Health status' })
  @ApiResponse({ status: 503, description: 'Service unavailable' })
  async check(): Promise<HealthCheckResult> {
    const timestamp = new Date().toISOString();
    const version = this.config.get<string>('app.version', '1.0.0');
    const environment = this.config.get<string>(
      'app.environment',
      this.config.get<string>('app.nodeEnv', 'development'),
    );
    const isProduction =
      this.config.get<string>('app.nodeEnv', 'development') === 'production';
    // In production a missing Redis is a real outage (OTP, password reset and
    // rate limiting depend on it), so it must surface as unhealthy rather
    // than silently "disabled".
    const notConfiguredStatus = isProduction ? 'unhealthy' : 'disabled';

    // Check database (Supabase)
    let dbStatus: HealthCheckResult['services']['database'] = {
      status: 'unhealthy',
      error: 'Not checked',
    };
    try {
      const dbStart = Date.now();
      await withTimeout(
        Promise.resolve(
          this.supabase.client.from('users').select('id').limit(1),
        ),
        PROBE_TIMEOUT_MS,
        'Database health probe',
      );
      dbStatus = { status: 'healthy', latencyMs: Date.now() - dbStart };
    } catch (error) {
      dbStatus = { status: 'unhealthy', error: (error as Error).message };
    }

    // Check Redis
    let redisStatus: HealthCheckResult['services']['redis'] = {
      status: notConfiguredStatus,
      error: 'Redis not configured',
    };
    if (this.redis.isAvailable()) {
      const health = await this.redis.healthCheck();
      redisStatus = health.healthy
        ? { status: 'healthy', latencyMs: health.latencyMs }
        : { status: 'unhealthy', error: health.error };
    }

    // Check Password Reset Redis
    let redisPrStatus: HealthCheckResult['services']['redisPasswordReset'] = {
      status: notConfiguredStatus,
      error: 'Redis not configured',
    };
    if (this.passwordResetRedis.client) {
      const health = await this.passwordResetRedis.healthCheck();
      redisPrStatus = health.healthy
        ? { status: 'healthy', latencyMs: health.latencyMs }
        : { status: 'unhealthy', error: health.error };
    }

    // Determine overall status
    const criticalServices = [dbStatus, redisStatus, redisPrStatus].filter(
      (s) => s.status !== 'disabled',
    );
    const overallStatus = criticalServices.every((s) => s.status === 'healthy')
      ? 'healthy'
      : criticalServices.some((s) => s.status === 'unhealthy')
        ? 'unhealthy'
        : 'degraded';

    const result: HealthCheckResult = {
      status: overallStatus,
      timestamp,
      services: {
        api: { status: 'healthy', version, environment },
        database: dbStatus,
        redis: redisStatus,
        redisPasswordReset: redisPrStatus,
      },
    };

    return result;
  }
}
