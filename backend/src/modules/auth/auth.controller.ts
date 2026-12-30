import {
  Controller,
  Post,
  Body,
  UseGuards,
  Get,
  Req,
  Res,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  ApiTags,
  ApiOperation,
  ApiBody,
  ApiResponse,
  ApiCookieAuth,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { AuthService } from './auth.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { Public } from '../../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ActiveAccountGuard } from '../../common/guards/active-account.guard.js';
import { Permissions } from '../../common/decorators/permissions.decorator.js';
import {
  RegisterClientDto,
  RegisterCodeDto,
  RegisterProviderDto,
  LoginDto,
  GoogleLoginDto,
  RefreshDto,
  LogoutDto,
  TokenResponse,
  MeResponse,
} from './dto/auth.dto.js';
import {
  ForgotPasswordOtpDto,
  VerifyResetOtpDto,
  ResendResetOtpDto,
  ResetPasswordDto,
} from './dto/email-otp.dto.js';
import { Throttle } from '@nestjs/throttler';
import { ConfigService } from '@nestjs/config';
import { PasswordResetOtpService } from './password-reset-otp.service.js';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private auth: AuthService,
    private passwordResetOtp: PasswordResetOtpService,
    private config: ConfigService,
  ) {}

  private parseMs(value: string): number {
    const match = String(value).match(/^(\d+)([mhd]?)$/);
    if (!match) return 7 * 24 * 60 * 60 * 1000;
    const num = parseInt(match[1], 10);
    const unit = match[2];
    const mult =
      { m: 60 * 1000, h: 60 * 60 * 1000, d: 24 * 60 * 60 * 1000 }[unit] ?? 1000;
    return num * mult;
  }

  private setRefreshCookie(res: Response, token: string) {
    const maxAge = this.parseMs(
      this.config.get<string>('auth.refreshExpiration', '7d'),
    );
    res.cookie('refresh_token', token, {
      httpOnly: true,
      sameSite: this.config.get<string>('cookie.sameSite', 'lax') as any,
      secure: this.config.get<string>('cookie.secure', 'false') === 'true',
      path: '/api/auth/refresh',
      maxAge,
    });
  }

  private clearRefreshCookie(res: Response) {
    res.clearCookie('refresh_token', { path: '/api/auth/refresh' });
  }

  private extractAccessToken(req: Request): string | undefined {
    const header = req.headers.authorization;
    return header?.startsWith('Bearer ') ? header.slice(7) : undefined;
  }

  private tokenResponse(result: {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    user: any;
  }) {
    return {
      access_token: result.accessToken,
      refresh_token: result.refreshToken,
      expires_in: result.expiresIn,
      user: result.user,
    };
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @Post('register/email-code')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send the sign-up code to an e-mail address' })
  registerCode(@Body() dto: RegisterCodeDto) {
    return this.auth.sendRegisterCode(dto);
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('register/client')
  @ApiOperation({
    summary: 'Register a client account',
    description:
      'Creates a CLIENT account and returns access/refresh tokens ' +
      'immediately. Needs the code sent by register/email-code.',
  })
  @ApiBody({ type: RegisterClientDto })
  @ApiResponse({
    status: 201,
    description: 'Client account created, tokens issued',
    type: TokenResponse,
  })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 409, description: 'Duplicate email or phone' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  async registerClient(
    @Body() dto: RegisterClientDto,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const result = await this.auth.registerClient(dto, req);
    this.setRefreshCookie(res, result.refreshToken);
    return res.json(this.tokenResponse(result));
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @Post('register/provider')
  @ApiOperation({
    summary: 'Register a professional account',
    description:
      'Creates a TRANSITAIRE account with pending professional verification ' +
      'and returns access/refresh tokens. Needs the code sent by register/email-code.',
  })
  @ApiBody({ type: RegisterProviderDto })
  @ApiResponse({
    status: 201,
    description: 'Provider account created, tokens issued',
    type: TokenResponse,
  })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 409, description: 'Duplicate email or phone' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  async registerProvider(
    @Body() dto: RegisterProviderDto,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const result = await this.auth.registerProvider(dto, req);
    this.setRefreshCookie(res, result.refreshToken);
    return res.json(this.tokenResponse(result));
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('google')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sign in or sign up with a Google ID token (mobile app)' })
  async google(@Body() dto: GoogleLoginDto, @Req() req: Request, @Res() res: Response) {
    const result = await this.auth.googleLogin(dto, req);
    if ('needsProfile' in result) return res.json(result);
    this.setRefreshCookie(res, result.refreshToken);
    return res.json(this.tokenResponse(result));
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Login with email or phone',
    description: 'Returns access and refresh tokens.',
  })
  @ApiBody({ type: LoginDto })
  @ApiResponse({
    status: 200,
    description: 'Authenticated',
    type: TokenResponse,
  })
  @ApiResponse({ status: 401, description: 'Invalid credentials' })
  @ApiResponse({
    status: 403,
    description: 'Account suspended/disabled/locked',
  })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const result = await this.auth.login(dto, req);
    this.setRefreshCookie(res, result.refreshToken);
    return res.json({
      access_token: result.accessToken,
      refresh_token: result.refreshToken,
      expires_in: result.expiresIn,
      user: result.user,
    });
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Refresh access token',
    description: 'Rotates the refresh token (single-use).',
  })
  @ApiCookieAuth('refresh_token')
  @ApiBody({ type: RefreshDto })
  @ApiResponse({
    status: 200,
    description: 'Tokens refreshed',
    type: TokenResponse,
  })
  @ApiResponse({ status: 401, description: 'Missing, invalid or expired refreshToken' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  async refresh(
    @Body() dto: RefreshDto,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const token =
      dto.refreshToken ??
      (req.cookies as Record<string, string> | undefined)?.['refresh_token'];
    const result = await this.auth.refresh({ refreshToken: token }, req);
    this.setRefreshCookie(res, result.refreshToken);
    return res.json({
      access_token: result.accessToken,
      refresh_token: result.refreshToken,
      expires_in: result.expiresIn,
      user: result.user,
    });
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Logout current session',
    description: 'Revokes the session identified by the refresh token.',
  })
  @ApiBody({ type: LogoutDto })
  @ApiResponse({ status: 200, description: 'Logged out successfully' })
  @ApiResponse({ status: 400, description: 'Missing refreshToken' })
  @ApiResponse({ status: 401, description: 'Invalid or expired refresh token' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  async logout(
    @Body() dto: LogoutDto,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    await this.auth.logoutByRefreshToken(dto.refreshToken, req);
    this.clearRefreshCookie(res);
    return res.json({ success: true, message: 'Déconnecté avec succès' });
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Request password reset OTP',
    description:
      'Sends a 6-digit OTP to the email address for password reset. ' +
      'IMPORTANT: Always returns HTTP 200 with generic success response to prevent account enumeration. ' +
      'The actual email delivery status is logged server-side only. ' +
      'Frontend must NOT assume email was delivered based on this response.',
  })
  @ApiBody({ type: ForgotPasswordOtpDto })
  @ApiResponse({
    status: 200,
    description:
      'OTP send initiated (generic response - does not confirm email delivery)',
    schema: {
      example: {
        success: true,
        message:
          'Si un compte existe avec cet email, un code de vérification a été envoyé.',
        challengeId: 'abc123...',
      },
    },
  })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  async forgotPassword(@Body() dto: ForgotPasswordOtpDto) {
    return this.passwordResetOtp.requestPasswordReset(dto.email);
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('verify-reset-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Verify password reset OTP',
    description:
      'Verifies the 6-digit OTP and returns a short-lived reset authorization token.',
  })
  @ApiBody({ type: VerifyResetOtpDto })
  @ApiResponse({
    status: 200,
    description: 'OTP verified, reset token issued',
    schema: {
      example: { resetToken: 'abc123...', expiresIn: 600 },
    },
  })
  @ApiResponse({ status: 401, description: 'Invalid or expired OTP' })
  @ApiResponse({ status: 403, description: 'Too many attempts' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  async verifyResetOtp(@Body() dto: VerifyResetOtpDto) {
    return this.passwordResetOtp.verifyOtpAndGetResetToken(
      dto.email,
      dto.otp,
      dto.challengeId,
    );
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @Post('resend-reset-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Resend password reset OTP',
    description:
      'Resends a new 6-digit OTP. Enforces 60-second cooldown and hourly rate limits. ' +
      'IMPORTANT: Always returns HTTP 200 with generic success response to prevent account enumeration. ' +
      'The actual email delivery status is logged server-side only. ' +
      'Frontend must NOT assume email was delivered based on this response.',
  })
  @ApiBody({ type: ResendResetOtpDto })
  @ApiResponse({
    status: 200,
    description:
      'OTP resend initiated (generic response - does not confirm email delivery)',
    schema: {
      example: {
        success: true,
        message:
          'Si un compte existe avec cet email, un nouveau code de vérification a été envoyé.',
      },
    },
  })
  @ApiResponse({
    status: 429,
    description: 'Cooldown not elapsed or rate limit exceeded',
  })
  async resendResetOtp(@Body() dto: ResendResetOtpDto) {
    return this.passwordResetOtp.resendOtp(dto.email);
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reset password with authorization token',
    description:
      'Resets password using the short-lived reset token from verify-reset-otp. Invalidates all sessions.',
  })
  @ApiBody({ type: ResetPasswordDto })
  @ApiResponse({
    status: 200,
    description: 'Password reset successful',
    schema: {
      example: {
        success: true,
        message: 'Votre mot de passe a été réinitialisé avec succès.',
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Passwords do not match or weak password',
  })
  @ApiResponse({
    status: 403,
    description: 'Invalid, expired, or already used reset token',
  })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.passwordResetOtp.resetPassword(
      dto.email,
      dto.resetToken,
      dto.newPassword,
      dto.confirmPassword,
    );
  }

  @UseGuards(JwtAuthGuard, ActiveAccountGuard)
  @Permissions('auth:me')
  @Get('me')
  @ApiOperation({
    summary: 'Get current user profile',
    description: 'Returns the authenticated user profile.',
  })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'User profile', type: MeResponse })
  @ApiResponse({ status: 401, description: 'Unauthenticated' })
  @ApiResponse({ status: 403, description: 'Account not active' })
  async me(@CurrentUser() user: any) {
    return this.auth.me(user.id);
  }
}
