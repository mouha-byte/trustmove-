import { NestFactory } from '@nestjs/core';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { ConfigService } from '@nestjs/config';
import {
  assertCorsConfiguration,
  buildCorsOptions,
  isOriginAllowed,
  type CorsSettings,
} from './config/cors.options.js';
import type { Application } from 'express';

// Render does not set NODE_ENV. Without this the app silently runs in
// 'development' mode on the platform: dev CORS origins replace the
// production allow-list (browser preflights from the real frontend get a
// 404), TRUST_PROXY/HSTS/secure-cookie defaults stay insecure, and
// development-only fallbacks (e.g. in-memory OTP store) become eligible.
// Default to production whenever we are on Render and NODE_ENV is unset.
if (!process.env.NODE_ENV && process.env.RENDER) {
  process.env.NODE_ENV = 'production';
}

async function bootstrap() {
  const bootStart = Date.now();
  console.log(
    `[startup] process started env=${process.env.NODE_ENV ?? 'development'} ` +
      `port=${process.env.PORT ?? '3000(default)'}`,
  );
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  console.log(`[startup] Nest application initialized (+${Date.now() - bootStart}ms)`);
  const config = app.get(ConfigService);

  // Graceful shutdown: SIGINT/SIGTERM trigger onModuleDestroy/onApplicationShutdown
  // (closes the HTTP server and lets providers like Redis disconnect cleanly).
  app.enableShutdownHooks();

  // Trusted proxy: TRUST_PROXY controls Express' `trust proxy` setting.
  // Accepts 'true' | 'false' | hop count | comma-separated IPs/CIDRs so the
  // deployment topology decides which X-Forwarded-* headers are honored.
  // Client-supplied forwarding headers are never trusted by default.
  const expressApp = app.getHttpAdapter().getInstance() as Application;
  const trustedProxy = config.get<{
    enabled?: boolean;
    value?: boolean | number | string[];
  }>('trustedProxy', { enabled: false, value: false });
  expressApp.set(
    'trust proxy',
    trustedProxy.value ?? trustedProxy.enabled ?? false,
  );

  // CORS: explicit trusted origins only. A wildcard is a configuration
  // error in production and must refuse to start.
  const nodeEnv = config.get<string>('app.nodeEnv', 'development');
  const cors = config.get<CorsSettings>('cors', {
    origins: [],
    allowCredentials: true,
    allowWildcardWithCredentials: false,
  });

  // Effective deployment environment: APP_ENV (e.g. 'test' on the Render
  // test service) wins over NODE_ENV so test/prod CORS policies stay
  // isolated even though both run NODE_ENV=production.
  const corsEnv = cors.environment ?? nodeEnv;

  assertCorsConfiguration(cors, corsEnv);
  if (corsEnv === 'production' && cors.origins.length === 0) {
    console.warn(
      'CORS_ORIGIN is not set in production; all cross-origin requests will be rejected.',
    );
  }

  // TEMPORARY CORS diagnostics (opt-in with CORS_DEBUG=true). Logs only
  // non-sensitive OPTIONS metadata — method, request URLs and the Origin
  // header — plus whether the active policy accepts that origin. It never
  // logs bodies, tokens, cookies or secrets, and it always calls next() so it
  // cannot reject a preflight. Registered before the CORS middleware so every
  // OPTIONS request is observed. Remove once production CORS is confirmed.
  if (process.env.CORS_DEBUG === 'true') {
    expressApp.use((req, res, next) => {
      if (req.method === 'OPTIONS') {
        const origin = req.headers.origin;
        const decision = origin
          ? isOriginAllowed(origin, cors, corsEnv)
            ? 'accept'
            : 'reject'
          : 'no-origin';
        console.log(
          `[cors-debug] OPTIONS originalUrl=${req.originalUrl} url=${req.url} ` +
            `method=${req.method} origin=${origin ?? '<none>'} decision=${decision}`,
        );
      }
      next();
    });
  }

  // Registered before cookie parsing, the global prefix, module middleware and
  // routes so OPTIONS preflight requests are answered by the CORS middleware
  // before authentication guards can reject them.
  app.enableCors(buildCorsOptions(cors, corsEnv));
  console.log(
    `CORS enabled for origins: ${cors.origins.join(', ')} ` +
      `(credentials: ${cors.allowCredentials})`,
  );

  app.use(cookieParser());
  app.setGlobalPrefix('api');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
      // Log WHICH fields failed validation (property + constraint names
      // only — never values) so 400s are diagnosable in production logs.
      exceptionFactory: (errors) => {
        const summary = errors
          .map(
            (e) =>
              `${e.property}:${Object.keys(e.constraints ?? {}).join('|')}`,
          )
          .join(', ');
        console.warn(`Validation failed: ${summary}`);
        return new BadRequestException(
          errors
            .map((e) => Object.values(e.constraints ?? {}).join(', '))
            .filter(Boolean)
            .join('; ') || 'Validation failed',
        );
      },
    }),
  );

  // Port comes from the validated app config (Joi: PORT number, default 3000).
  const port = config.get<number>('app.port', 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT configuration: ${port}`);
  }

  const documentBuilder = new DocumentBuilder()
    .setTitle('TrustMove Tunisie API')
    .setDescription(
      'TrustMove Tunisie — backend de dédouanement. ' +
        'Architecture modulaire NestJS adossée à Supabase PostgreSQL. ' +
        'Authentification JWT (access + refresh), RBAC par permissions, ' +
        'demandes transit/customs unifiées, offres prestataires, ' +
        "dossiers d'exécution par étapes, paiements et notifications.",
    )
    .setVersion('1.1.0')
    .addServer(`http://localhost:${port}`, 'Local')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'access-token',
    )
    .addTag('Auth', 'Inscription, connexion, refresh, mot de passe oublié')
    .addTag('OTP', 'Vérification par code unique (email/SMS)')
    .addTag('Users', 'Profil utilisateur et gestion administrative')
    .addTag('Transits', 'Demandes de dédouanement (customs)')
    .addTag('Offers', 'Offres des transitaires')
    .addTag('Execution Dossiers', "Suivi des étapes d'exécution")
    .addTag('Payments', 'Paiements en ligne et validations locales')
    .addTag('Documents', 'Pièces jointes (Supabase Storage, URLs signées)')
    .addTag('Notifications', 'Notifications in-app')
    .addTag('Dashboard', 'Statistiques client')
    .addTag('Customs', 'Estimateur de droits et taxes')
    .addTag('Tracking', 'Suivi public des dossiers')
    .addTag('Admin', 'Paramètres, audit, validation documents')
    .addTag('Reference Data', 'Tables de référence (catalogues)')
    .addTag('WhatsApp', 'Contact WhatsApp')
    .addTag('Email', 'Emails transactionnels (Brevo) - templates, envoi, logs')
    .addTag('Webhooks', 'Webhooks externes (Brevo, Konnect, etc.)')
    .build();
  const document = SwaggerModule.createDocument(app, documentBuilder);
  SwaggerModule.setup('docs', app, document, {
    swaggerOptions: {
      theme: 'light',
    },
  } as any);

  // Liveness probe for platform health checks (Render). This is a shallow
  // "process is up" response only — /api/health remains the authoritative
  // dependency check.
  expressApp.get('/', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  await app.listen(port, '0.0.0.0');
  console.log(
    `[startup] listening on 0.0.0.0:${port} — ready (+${Date.now() - bootStart}ms)`,
  );
}

bootstrap().catch((err) => {
  if ((err as NodeJS.ErrnoException)?.code === 'EADDRINUSE') {
    const port = Number(process.env.PORT) || 3000;
    console.error(
      `Cannot start: port ${port} is already in use. ` +
        'Another backend instance is probably running — stop it first ' +
        'or set PORT to a different value.',
    );
  } else {
    console.error(err);
  }
  process.exit(1);
});
