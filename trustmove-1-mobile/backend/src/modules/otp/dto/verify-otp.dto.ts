import {
  IsString,
  IsEnum,
  IsNotEmpty,
  IsNumberString,
  MinLength,
  MaxLength,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { OtpPurpose } from '../interfaces/otp.interface.js';

export class VerifyOtpDto {
  @ApiProperty({
    example: 'user@example.com',
    description: 'Email address or phone number',
  })
  @IsNotEmpty({ message: 'Le destinataire est requis' })
  @IsString()
  recipient: string;

  @ApiProperty({
    example: '123456',
    description: '6-digit OTP code',
  })
  @IsNotEmpty({ message: 'Le code OTP est requis' })
  @IsNumberString()
  @MinLength(6, { message: 'Le code OTP doit contenir 6 chiffres' })
  @MaxLength(6, { message: 'Le code OTP doit contenir 6 chiffres' })
  code: string;

  @ApiProperty({
    enum: OtpPurpose,
    example: OtpPurpose.EMAIL_VERIFICATION,
    description: 'Purpose of the OTP',
  })
  @IsEnum(OtpPurpose, { message: 'Purpose invalide' })
  @IsNotEmpty({ message: 'Le purpose est requis' })
  purpose: OtpPurpose;
}
