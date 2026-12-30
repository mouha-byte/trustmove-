import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { APP_GUARD, APP_INTERCEPTOR, APP_FILTER, APP_PIPE } from '@nestjs/core';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { RolesGuard } from './guards/roles.guard.js';
import { PermissionGuard } from './guards/permission.guard.js';
import { LoggingInterceptor } from './interceptors/logging.interceptor.js';
import { TransformInterceptor } from './interceptors/transform.interceptor.js';
import { GlobalExceptionFilter } from './filters/http-exception.filter.js';
import { ValidationPipe } from './pipes/validation.pipe.js';
import { ClientIpThrottlerGuard } from './throttler/client-ip-throttler.guard.js';
import { GeolocationService } from './services/geolocation.service.js';

@Module({
  imports: [HttpModule],
  providers: [
    { provide: APP_GUARD, useClass: ClientIpThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
    { provide: APP_PIPE, useClass: ValidationPipe },
    JwtAuthGuard,
    RolesGuard,
    PermissionGuard,
    ClientIpThrottlerGuard,
    GeolocationService,
  ],
  exports: [RolesGuard, JwtAuthGuard, PermissionGuard, ClientIpThrottlerGuard, GeolocationService],
})
export class CommonModule {}
