import { IsEmail, IsString, Length, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ForgotPasswordOtpDto {
  @ApiProperty({ example: 'user@example.com', description: 'Email address' })
  @IsEmail({}, { message: "Format d'email invalide" })
  email: string;
}

export class VerifyResetOtpDto {
  @ApiProperty({ example: 'user@example.com', description: 'Email address' })
  @IsEmail({}, { message: "Format d'email invalide" })
  email: string;

  @ApiProperty({
    example: 'abc123...',
    description: 'Challenge ID from forgot-password response',
  })
  @IsString()
  @Length(32, 64, { message: 'Challenge ID invalide' })
  challengeId: string;

  @ApiProperty({ example: '123456', description: '6-digit OTP code' })
  @IsString()
  @Length(6, 6, { message: 'Le code doit contenir 6 chiffres' })
  @Matches(/^\d{6}$/, {
    message: 'Le code doit contenir uniquement des chiffres',
  })
  otp: string;
}

export class ResendResetOtpDto {
  @ApiProperty({ example: 'user@example.com', description: 'Email address' })
  @IsEmail({}, { message: "Format d'email invalide" })
  email: string;
}

export class ResetPasswordDto {
  @ApiProperty({ example: 'user@example.com', description: 'Email address' })
  @IsEmail({}, { message: "Format d'email invalide" })
  email: string;

  @ApiProperty({
    example: 'abc123...',
    description: 'Reset authorization token from verify-reset-otp',
  })
  @IsString()
  @Length(32, 128, { message: 'Token invalide' })
  resetToken: string;

  @ApiProperty({ example: 'NewPassword123!', description: 'New password' })
  @IsString()
  @Length(8, 128, {
    message: 'Le mot de passe doit contenir au moins 8 caractères',
  })
  newPassword: string;

  @ApiProperty({
    example: 'NewPassword123!',
    description: 'Confirm new password',
  })
  @IsString()
  @Length(8, 128, {
    message: 'Le mot de passe doit contenir au moins 8 caractères',
  })
  confirmPassword: string;
}
