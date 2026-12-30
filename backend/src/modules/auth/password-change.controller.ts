import {
  Controller,
  Post,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PasswordChangeService } from './password-change.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import {
  VerifyPasswordChangeOtpDto,
  ConfirmPasswordChangeDto,
} from './dto/password-change.dto.js';

/**
 * Authenticated password-change flow:
 *   POST /auth/password-change/request-otp → OTP to the REGISTERED email
 *   POST /auth/password-change/verify-otp  → single-use change token
 *   POST /auth/password-change/confirm     → sets the new password
 *
 * Re-calling `request-otp` acts as resend (per-email cooldown + hourly rate
 * limit enforced by the OTP store). The user id is ALWAYS taken from the
 * access token — clients cannot choose whose password is changed, and no
 * email/userId is accepted in any request body.
 *
 * This is independent from POST /auth/password-reset/* (forgot password):
 * different OTP purpose, different store namespace, JWT required.
 */
@ApiTags('Auth - Password Change')
@Controller('auth/password-change')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('access-token')
export class PasswordChangeController {
  constructor(private readonly passwordChange: PasswordChangeService) {}

  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @Post('request-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Request a password-change OTP',
    description:
      'Sends a 6-digit verification code to the email registered on the ' +
      'authenticated account. Requires a valid access token. Re-call to ' +
      'resend (subject to cooldown).',
  })
  @ApiResponse({
    status: 200,
    description: 'OTP sent',
    schema: {
      example: { challengeId: 'abc123', expiresIn: 300 },
    },
  })
  @ApiResponse({ status: 401, description: 'Unauthenticated' })
  @ApiResponse({ status: 404, description: 'Account not found' })
  @ApiResponse({ status: 429, description: 'Rate limit / resend cooldown' })
  @ApiResponse({ status: 503, description: 'Store or email unavailable' })
  async requestOtp(@CurrentUser() user: any) {
    return this.passwordChange.requestOtp(user.id);
  }

  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('verify-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Verify the password-change OTP',
    description:
      'Verifies the OTP and returns a short-lived, single-use ' +
      'password-change authorization token. Does NOT change the password.',
  })
  @ApiResponse({
    status: 200,
    description: 'OTP verified, change token issued',
    schema: {
      example: { passwordChangeToken: 'abc123', expiresIn: 600 },
    },
  })
  @ApiResponse({ status: 400, description: 'Invalid OTP format' })
  @ApiResponse({ status: 401, description: 'Invalid or expired OTP' })
  @ApiResponse({ status: 403, description: 'Too many attempts' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  async verifyOtp(
    @CurrentUser() user: any,
    @Body() dto: VerifyPasswordChangeOtpDto,
  ) {
    return this.passwordChange.verifyOtp(user.id, dto.challengeId, dto.otp);
  }

  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Confirm the password change',
    description:
      'Consumes the single-use password-change token and sets the new ' +
      'password on the authenticated account. All existing sessions are ' +
      'revoked — the user must log in again with the new password.',
  })
  @ApiResponse({
    status: 200,
    description: 'Password changed',
    schema: {
      example: {
        success: true,
        message: 'Votre mot de passe a été modifié avec succès.',
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Password policy violation' })
  @ApiResponse({ status: 401, description: 'Unauthenticated' })
  @ApiResponse({ status: 403, description: 'Invalid, expired or used token' })
  @ApiResponse({ status: 404, description: 'Account not found' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  @ApiResponse({ status: 503, description: 'Store or database unavailable' })
  async confirm(
    @CurrentUser() user: any,
    @Body() dto: ConfirmPasswordChangeDto,
  ) {
    return this.passwordChange.confirm(
      user.id,
      dto.passwordChangeToken,
      dto.newPassword,
    );
  }
}
