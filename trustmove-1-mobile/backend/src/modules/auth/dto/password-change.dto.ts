import { IsNotEmpty, IsString, Length, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class VerifyPasswordChangeOtpDto {
  @ApiProperty({
    description: 'Challenge id returned by the request-otp endpoint',
  })
  @IsString()
  @IsNotEmpty()
  challengeId: string;

  @ApiProperty({ description: '6-digit OTP code', example: '123456' })
  @IsString()
  @Length(6, 6)
  @Matches(/^\d{6}$/, { message: 'otp must be a 6-digit code' })
  otp: string;
}

export class ConfirmPasswordChangeDto {
  @ApiProperty({
    description: 'Short-lived, single-use password-change authorization token',
  })
  @IsString()
  @IsNotEmpty()
  passwordChangeToken: string;

  @ApiProperty({
    description: 'New password (min 8 chars, at least one letter and one digit)',
    example: 'Str0ngPass!',
  })
  @IsString()
  @IsNotEmpty()
  newPassword: string;
}
