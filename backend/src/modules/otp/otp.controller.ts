import { Controller, Post, Body, HttpCode, HttpStatus } from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { OtpService } from './otp.service.js';
import { SendOtpDto } from './dto/send-otp.dto.js';
import { VerifyOtpDto } from './dto/verify-otp.dto.js';

@ApiTags('OTP')
@Controller('otp')
export class OtpController {
  constructor(private readonly otpService: OtpService) {}

  @Post('send')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send OTP code',
    description:
      'Send a one-time password code via email or SMS for verification purposes',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'OTP sent successfully',
    schema: {
      example: {
        success: true,
        message: 'Code de vérification envoyé avec succès',
      },
    },
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input (email/phone format, channel, or purpose)',
  })
  @ApiResponse({
    status: HttpStatus.TOO_MANY_REQUESTS,
    description: 'Rate limit exceeded (too many requests or resend cooldown)',
  })
  async sendOtp(@Body() dto: SendOtpDto) {
    return this.otpService.sendOtp({
      recipient: dto.recipient,
      channel: dto.channel,
      purpose: dto.purpose,
    });
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Verify OTP code',
    description:
      'Verify a one-time password code for authentication or account actions',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'OTP verified successfully',
    schema: {
      example: {
        success: true,
        message: 'Code vérifié avec succès',
      },
    },
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input (recipient, code format, or purpose)',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Invalid or expired OTP code',
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'Too many verification attempts',
  })
  async verifyOtp(@Body() dto: VerifyOtpDto) {
    return this.otpService.verifyOtp({
      recipient: dto.recipient,
      code: dto.code,
      purpose: dto.purpose,
    });
  }

  @Post('resend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Resend OTP code',
    description: 'Resend a one-time password code (subject to cooldown period)',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'OTP resent successfully',
    schema: {
      example: {
        success: true,
        message: 'Code de vérification envoyé avec succès',
      },
    },
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input',
  })
  @ApiResponse({
    status: HttpStatus.TOO_MANY_REQUESTS,
    description: 'Rate limit exceeded or resend cooldown not elapsed',
  })
  async resendOtp(@Body() dto: SendOtpDto) {
    return this.otpService.resendOtp({
      recipient: dto.recipient,
      channel: dto.channel,
      purpose: dto.purpose,
    });
  }
}
