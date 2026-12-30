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
import { EmailChangeService } from './email-change.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import {
  RequestEmailChangeDto,
  VerifyEmailChangeOtpDto,
} from './dto/email-change.dto.js';

/**
 * Authenticated email-change flow:
 *   POST /auth/email-change/request → sends an OTP to the NEW email address
 *   POST /auth/email-change/verify  → verifies the OTP and swaps users.email
 *
 * Re-calling `request` acts as resend: the per-user cooldown and hourly rate
 * limit are enforced by the shared OTP store. `users.email` is never modified
 * before a successful OTP verification.
 *
 * The user id is ALWAYS taken from the access token — clients cannot choose
 * which account's email is changed.
 */
@ApiTags('Auth - Email Change')
@Controller('auth/email-change')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('access-token')
export class EmailChangeController {
  constructor(private readonly emailChange: EmailChangeService) {}

  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @Post('request')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Request an email-change OTP',
    description:
      'Validates the new email address, stores it as the pending email on ' +
      'the authenticated account and sends a 6-digit verification code to ' +
      'the NEW address. Does NOT change the account email. Re-calling this ' +
      'endpoint resends the code (subject to the resend cooldown).',
  })
  @ApiResponse({
    status: 200,
    description: 'OTP sent to the new address',
    schema: {
      example: { challengeId: 'abc123', expiresIn: 300 },
    },
  })
  @ApiResponse({ status: 400, description: 'Invalid email format or same as current' })
  @ApiResponse({ status: 401, description: 'Unauthenticated' })
  @ApiResponse({ status: 404, description: 'Account not found' })
  @ApiResponse({ status: 409, description: 'Email already used by another account' })
  @ApiResponse({ status: 429, description: 'Rate limit / resend cooldown' })
  @ApiResponse({ status: 503, description: 'Store or email unavailable' })
  async request(@CurrentUser() user: any, @Body() dto: RequestEmailChangeDto) {
    return this.emailChange.requestEmailChange(user.id, dto.newEmail);
  }

  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Verify the email-change OTP',
    description:
      'Verifies the OTP against the authenticated account\'s pending email ' +
      'and, on success, atomically updates users.email, marks the new ' +
      'address as verified and clears the pending state. The OTP is ' +
      'single-use.',
  })
  @ApiResponse({
    status: 200,
    description: 'Email changed',
    schema: {
      example: {
        success: true,
        email: 'new.address@example.com',
        emailVerifiedAt: '2025-01-01T00:00:00.000Z',
      },
    },
  })
  @ApiResponse({ status: 400, description: 'No pending email change' })
  @ApiResponse({ status: 401, description: 'Invalid or expired OTP' })
  @ApiResponse({ status: 403, description: 'Too many attempts' })
  @ApiResponse({ status: 409, description: 'Email claimed by another account' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  @ApiResponse({ status: 503, description: 'Store or database unavailable' })
  async verify(@CurrentUser() user: any, @Body() dto: VerifyEmailChangeOtpDto) {
    return this.emailChange.verifyEmailChange(
      user.id,
      dto.challengeId,
      dto.otp,
    );
  }
}
