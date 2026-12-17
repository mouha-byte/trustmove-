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
import { ThrottlerGuard } from '@nestjs/throttler';
import { GeolocationService } from './services/geolocation.service.js';

@Module({
  imports: [HttpModule],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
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
    ThrottlerGuard,
    GeolocationService,
  ],
  exports: [RolesGuard, JwtAuthGuard, PermissionGuard, ThrottlerGuard, GeolocationService],
})
export class CommonModule {}
