import { IsEmail, IsNotEmpty, IsString, Length, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class RequestEmailChangeDto {
  @ApiProperty({
    description: 'New email address that will receive the verification code',
    example: 'new.address@example.com',
  })
  @IsEmail({}, { message: 'newEmail must be a valid email address' })
  @IsNotEmpty()
  newEmail: string;
}

export class VerifyEmailChangeOtpDto {
  @ApiProperty({ description: 'Challenge id returned by the request endpoint' })
  @IsString()
  @IsNotEmpty()
  challengeId: string;

  @ApiProperty({ description: '6-digit OTP code sent to the new email', example: '123456' })
  @IsString()
  @Length(6, 6)
  @Matches(/^\d{6}$/, { message: 'otp must be a 6-digit code' })
  otp: string;
}
