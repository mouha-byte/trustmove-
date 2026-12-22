import { Module } from '@nestjs/common';
import { ConfigModule as NestConfigModule } from '@nestjs/config';
import Joi from 'joi';
import {
  appConfig,
  paymentConfig,
  supabaseConfig,
  authConfig,
  otpConfig,
  konnectConfig,
  clictopayConfig,
  oneSignalConfig,
  brevoConfig,
  rateLimitConfig,
  cookieConfig,
  corsConfig,
  requestIdConfig,
  httpLoggingConfig,
  requestSizeConfig,
  securityHeadersConfig,
  trustedProxyConfig,
  redisConfig,
  matchingConfig,
} from './index.js';

@Module({
  imports: [
    NestConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env'],
      load: [
        appConfig,
        paymentConfig,
        supabaseConfig,
        authConfig,
        otpConfig,
        konnectConfig,
        clictopayConfig,
        oneSignalConfig,
        brevoConfig,
        rateLimitConfig,
        cookieConfig,
        corsConfig,
        requestIdConfig,
        httpLoggingConfig,
        requestSizeConfig,
        securityHeadersConfig,
        trustedProxyConfig,
        redisConfig,
        matchingConfig,
      ],
      validationSchema: Joi.object({
        NODE_ENV: Joi.string()
          .valid('development', 'production', 'test')
          .default('development'),
        // Deployment environment, independent of NODE_ENV. Set APP_ENV=test
        // on the Render test service so it uses the test CORS origins instead
        // of the production allow-list. Defaults to NODE_ENV when unset.
        APP_ENV: Joi.string()
          .valid('development', 'production', 'test')
          .optional(),
        PORT: Joi.number().default(3000),
        FRONTEND_URL: Joi.string().allow('').default(''),
        ADMIN_URL: Joi.string().allow('').default(''),
        SUPABASE_STORAGE_BUCKET: Joi.string().default('provider-documents'),
        AUTH_RATE_LIMIT_WINDOW: Joi.number().default(60),
        AUTH_RATE_LIMIT_MAX: Joi.number().default(10),
        COOKIE_SECURE: Joi.string().default('false'),
        COOKIE_SAMESITE: Joi.string()
          .valid('lax', 'strict', 'none')
          .default('lax'),
        CORS_ORIGIN: Joi.string().allow('').default(''),
        CORS_ALLOW_CREDENTIALS: Joi.string()
          .valid('true', 'false')
          .default('true'),
        // WhatsApp consultation settings are DB-driven (Supabase) — no env vars.
        TRUSTMOVE_COMMISSION_PERCENT: Joi.number().default(10),
        CLICTOPAY_API_URL: Joi.string().uri().optional().allow(''),
        CLICTOPAY_USERNAME: Joi.string().optional().allow(''),
        CLICTOPAY_PASSWORD: Joi.string().optional().allow(''),
        SUPABASE_URL: Joi.string().required(),
        SUPABASE_ANON_KEY: Joi.string().required(),
        SUPABASE_SERVICE_ROLE_KEY: Joi.string().required(),
        // Brevo configuration - required when EMAIL_DELIVERY_ENABLED=true
        EMAIL_DELIVERY_ENABLED: Joi.boolean().default(false),
        BREVO_API_KEY: Joi.string()
          .when('EMAIL_DELIVERY_ENABLED', {
            is: true,
            then: Joi.required(),
            otherwise: Joi.optional(),
          })
          .description(
            'Brevo API key (required when EMAIL_DELIVERY_ENABLED=true)',
          ),
        BREVO_API_URL: Joi.string().uri().default('https://api.brevo.com/v3'),
        BREVO_SENDER_EMAIL: Joi.string()
          .email()
          .when('EMAIL_DELIVERY_ENABLED', {
            is: true,
            then: Joi.required(),
            otherwise: Joi.optional(),
          })
          .description(
            'Brevo verified sender email (required when EMAIL_DELIVERY_ENABLED=true)',
          ),
        BREVO_SENDER_NAME: Joi.string().default('TrustMove'),
        BREVO_REPLY_TO_EMAIL: Joi.string().email().optional().allow(''),
        BREVO_WEBHOOK_SECRET: Joi.string().optional(),
        BREVO_WEBHOOK_AUTH_TYPE: Joi.string()
          .valid('hmac', 'bearer', 'custom', 'auto', 'none')
          .default('hmac'),
        // OTP Configuration
        EMAIL_OTP_EXPIRY_MINUTES: Joi.number().default(5),
        EMAIL_OTP_LENGTH: Joi.number().default(6),
        EMAIL_OTP_MAX_ATTEMPTS: Joi.number().default(5),
        EMAIL_OTP_RESEND_COOLDOWN_SECONDS: Joi.number().default(60),
        EMAIL_OTP_MAX_REQUESTS_PER_HOUR: Joi.number().default(5),
        // Email Verification
        EMAIL_VERIFICATION_TOKEN_EXPIRY_HOURS: Joi.number().default(24),
        // Password Reset
        PASSWORD_RESET_TOKEN_EXPIRY_MINUTES: Joi.number().default(15),
        // Frontend URL
        APP_FRONTEND_URL: Joi.string().uri().optional().allow(''),
        // Public logo URL for branded emails (defaults to APP_FRONTEND_URL/logo.jpg)
        EMAIL_LOGO_URL: Joi.string().uri().optional().allow(''),
        // Email Security
        EMAIL_VERIFICATION_REQUIRED: Joi.boolean().default(true),
        EMAIL_OTP_ENABLED: Joi.boolean().default(true),
        EMAIL_DEFAULT_LANGUAGE: Joi.string()
          .valid('fr', 'ar', 'en')
          .default('fr'),
        JWT_SECRET: Joi.string().optional(),
        JWT_ACCESS_SECRET: Joi.string().optional(),
        JWT_ACCESS_ISSUER: Joi.string().default('trustmove'),
        JWT_ACCESS_AUDIENCE: Joi.string().default('trustmove-api'),
        JWT_ACCESS_EXPIRATION: Joi.string().optional(),
        JWT_REFRESH_SECRET: Joi.string().optional(),
        JWT_REFRESH_EXPIRATION: Joi.string().optional(),
        // Legacy OTP configuration (for compatibility)
        OTP_EXPIRATION_MINUTES: Joi.number().default(5),
        OTP_MAX_ATTEMPTS: Joi.number().default(5),
        OTP_RESEND_COOLDOWN_SECONDS: Joi.number().default(60),
        OTP_MAX_REQUESTS_PER_HOUR: Joi.number().default(10),
        // Redis Configuration
        // Preferred transport: Upstash Redis REST (both vars required).
        UPSTASH_REDIS_REST_URL: Joi.string().uri().optional().allow(''),
        UPSTASH_REDIS_REST_TOKEN: Joi.string().optional().allow(''),
        // Legacy TCP transport (node-redis): REDIS_URL or REDIS_HOST/PORT.
        REDIS_ENABLED: Joi.boolean().default(false),
        REDIS_URL: Joi.string().optional().allow(''),
        REDIS_HOST: Joi.string().default('127.0.0.1'),
        REDIS_PORT: Joi.number().default(6379),
        REDIS_USERNAME: Joi.string().optional().allow(''),
        REDIS_PASSWORD: Joi.string().optional().allow(''),
        REDIS_DB: Joi.number().default(0),
        REDIS_CONNECT_TIMEOUT: Joi.number().default(5000),
        REDIS_MAX_RETRIES: Joi.number().default(5),
        REDIS_TLS_ENABLED: Joi.boolean().default(false),
        PASSWORD_RESET_OTP_TTL_SECONDS: Joi.number().default(300),
        PASSWORD_RESET_MAX_ATTEMPTS: Joi.number().default(5),
        PASSWORD_RESET_RESEND_COOLDOWN_SECONDS: Joi.number().default(60),
        PASSWORD_RESET_RATE_LIMIT_PER_HOUR: Joi.number().default(10),
        PASSWORD_RESET_AUTH_TOKEN_TTL_SECONDS: Joi.number().default(600),
        OTP_PEPPER: Joi.string().optional().allow(''),
        // Middleware configuration
        REQUEST_ID_HEADER: Joi.string().default('X-Request-ID'),
        REQUEST_ID_MAX_LENGTH: Joi.number().default(128),
        REQUEST_ID_ENABLED: Joi.string().default('true'),
        HTTP_LOGGING_ENABLED: Joi.string().default('true'),
        HTTP_JSON_BODY_LIMIT: Joi.string().default('1mb'),
        HTTP_URLENCODED_BODY_LIMIT: Joi.string().default('1mb'),
        HTTP_AUTH_JSON_BODY_LIMIT: Joi.string().default('100kb'),
        HTTP_AUTH_URLENCODED_BODY_LIMIT: Joi.string().default('100kb'),
        RATE_LIMIT_ENABLED: Joi.string().default('true'),
        RATE_LIMIT_TTL: Joi.number().default(60000),
        RATE_LIMIT_MAX: Joi.number().default(100),
        SECURITY_HEADERS_ENABLED: Joi.string().default('true'),
        SECURITY_HSTS_ENABLED: Joi.string().optional(),
        TRUST_PROXY: Joi.string().default('false'),
        // Request → Transitaire matching notifications
        MATCHING_MAX_EMAIL_RECIPIENTS: Joi.number().min(1).max(500).default(50),
      }),
    }),
  ],
})
export class ConfigModule {}
