import { IsString, IsEnum, IsNotEmpty, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { OtpChannel, OtpPurpose } from '../interfaces/otp.interface.js';

const PHONE_REGEX = /^\+?[0-9]{7,15}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class SendOtpDto {
  @ApiProperty({
    example: 'user@example.com',
    description: 'Email address or phone number',
  })
  @IsNotEmpty({ message: 'Le destinataire est requis' })
  @IsString()
  recipient: string;

  @ApiProperty({
    enum: OtpChannel,
    example: OtpChannel.EMAIL,
    description: 'Delivery channel',
  })
  @IsEnum(OtpChannel, { message: 'Canal invalide' })
  @IsNotEmpty({ message: 'Le canal est requis' })
  channel: OtpChannel;

  @ApiProperty({
    enum: OtpPurpose,
    example: OtpPurpose.EMAIL_VERIFICATION,
    description: 'Purpose of the OTP',
  })
  @IsEnum(OtpPurpose, { message: 'Purpose invalide' })
  @IsNotEmpty({ message: 'Le purpose est requis' })
  purpose: OtpPurpose;
}
