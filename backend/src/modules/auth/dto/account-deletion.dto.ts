import { IsString, IsNotEmpty, Matches, Length } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class VerifyDeletionOtpDto {
  @ApiProperty({ description: 'Challenge id returned by request-otp' })
  @IsString()
  @IsNotEmpty()
  challengeId: string;

  @ApiProperty({ description: '6-digit OTP code', example: '123456' })
  @IsString()
  @Length(6, 6)
  @Matches(/^\d{6}$/, { message: 'otp must be a 6-digit code' })
  otp: string;
}

export class ConfirmDeletionDto {
  @ApiProperty({ description: 'Short-lived deletion authorization token' })
  @IsString()
  @IsNotEmpty()
  deletionToken: string;
}
