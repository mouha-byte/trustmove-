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
import { AccountDeletionService } from './account-deletion.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import {
  VerifyDeletionOtpDto,
  ConfirmDeletionDto,
} from './dto/account-deletion.dto.js';

/**
 * Authenticated account-deletion flow:
 *   POST /auth/account-deletion/request-otp  → sends OTP to the account email
 *   POST /auth/account-deletion/verify-otp   → returns a single-use deletion token
 *   POST /auth/account-deletion/confirm      → executes the deletion
 *
 * The user id is ALWAYS taken from the access token — clients cannot choose
 * which account is deleted.
 */
@ApiTags('Auth - Account Deletion')
@Controller('auth/account-deletion')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('access-token')
export class AccountDeletionController {
  constructor(private readonly accountDeletion: AccountDeletionService) {}

  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @Post('request-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Request account-deletion OTP',
    description:
      'Sends a 6-digit verification code to the email registered on the ' +
      'authenticated account. Requires a valid access token.',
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
    return this.accountDeletion.requestDeletionOtp(user.id);
  }

  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('verify-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Verify account-deletion OTP',
    description:
      'Verifies the OTP and returns a short-lived, single-use deletion ' +
      'authorization token. Does NOT delete the account.',
  })
  @ApiResponse({
    status: 200,
    description: 'OTP verified, deletion token issued',
    schema: {
      example: { deletionToken: 'abc123', expiresIn: 600 },
    },
  })
  @ApiResponse({ status: 400, description: 'Invalid OTP format' })
  @ApiResponse({ status: 401, description: 'Invalid or expired OTP' })
  @ApiResponse({ status: 403, description: 'Too many attempts' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  async verifyOtp(@CurrentUser() user: any, @Body() dto: VerifyDeletionOtpDto) {
    return this.accountDeletion.verifyDeletionOtp(user.id, dto.challengeId, dto.otp);
  }

  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @Post('confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Confirm account deletion',
    description:
      'Consumes the deletion authorization token and permanently deletes ' +
      'the authenticated account: personal data is removed or anonymized, ' +
      'commercial records are retained, all sessions are revoked and the ' +
      'account can never authenticate again. This is terminal and ' +
      'irreversible.',
  })
  @ApiResponse({
    status: 200,
    description: 'Account permanently deleted',
    schema: {
      example: {
        success: true,
        message: 'Votre compte a été définitivement supprimé.',
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Missing deletion token' })
  @ApiResponse({
    status: 403,
    description: 'Invalid, expired or already-used deletion token',
  })
  @ApiResponse({ status: 404, description: 'Account not found' })
  @ApiResponse({ status: 409, description: 'Account already deleted' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  @ApiResponse({ status: 503, description: 'Deletion temporarily unavailable' })
  async confirm(@CurrentUser() user: any, @Body() dto: ConfirmDeletionDto) {
    return this.accountDeletion.confirmDeletion(user.id, dto.deletionToken);
  }
}
