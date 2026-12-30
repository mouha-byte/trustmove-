import {
  IsEmail,
  IsString,
  MinLength,
  IsIn,
  IsOptional,
  Matches,
  IsNotEmpty,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PUBLIC_ROLES } from '../../../common/auth/roles.js';

const PHONE_REGEX = /^\+?[0-9]{7,15}$/;

export class RegisterDto {
  @ApiProperty({ example: 'user@example.com', description: 'Email address' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: '+21612345678', description: 'Phone number' })
  @IsString()
  @Matches(PHONE_REGEX, { message: 'Format de téléphone invalide' })
  phone: string;

  @ApiProperty({
    example: 'Password1',
    description: 'Password (min 8 chars, 1 letter, 1 digit)',
  })
  @IsString()
  @MinLength(8, {
    message: 'Le mot de passe doit contenir au moins 8 caractères',
  })
  password: string;

  @ApiPropertyOptional({ example: 'User' })
  @IsString()
  @IsOptional()
  firstName?: string;

  @ApiPropertyOptional({ example: 'Example' })
  @IsString()
  @IsOptional()
  lastName?: string;

  @ApiPropertyOptional({ example: 'fr', enum: ['fr', 'ar', 'en'] })
  @IsIn(['fr', 'ar', 'en'])
  @IsOptional()
  preferredLanguage?: 'fr' | 'ar' | 'en';

  @ApiPropertyOptional({ example: 'CLIENT', enum: ['CLIENT', 'TRANSITAIRE'] })
  @IsIn([...PUBLIC_ROLES])
  @IsOptional()
  role?: 'CLIENT' | 'TRANSITAIRE';
}

export class RegisterClientDto {
  @ApiProperty({ example: 'user@example.com', description: 'Email address' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: '+21612345678', description: 'Phone number' })
  @IsString()
  @Matches(PHONE_REGEX, { message: 'Format de téléphone invalide' })
  phone: string;

  @ApiProperty({
    example: 'Password1',
    description: 'Password (min 8 chars, 1 letter, 1 digit)',
  })
  @IsString()
  @MinLength(8, {
    message: 'Le mot de passe doit contenir au moins 8 caractères',
  })
  password: string;

  @ApiPropertyOptional({ example: 'User' })
  @IsString()
  @IsNotEmpty()
  firstName: string;

  @ApiPropertyOptional({ example: 'Example' })
  @IsString()
  @IsNotEmpty()
  lastName: string;

  @ApiPropertyOptional({ example: 'fr', enum: ['fr', 'ar', 'en'] })
  @IsIn(['fr', 'ar', 'en'])
  @IsOptional()
  preferredLanguage?: 'fr' | 'ar' | 'en';

  @ApiPropertyOptional({
    example: 'My Company',
    description: 'Company name (optional for clients)',
  })
  @IsString()
  @IsOptional()
  companyName?: string;
}

export class RegisterProviderDto {
  @ApiProperty({
    example: 'provider@example.com',
    description: 'Email address',
  })
  @IsEmail()
  email: string;

  @ApiProperty({ example: '+21612345678', description: 'Phone number' })
  @IsString()
  @Matches(PHONE_REGEX, { message: 'Format de téléphone invalide' })
  phone: string;

  @ApiProperty({
    example: 'Password1',
    description: 'Password (min 8 chars, 1 letter, 1 digit)',
  })
  @IsString()
  @MinLength(8, {
    message: 'Le mot de passe doit contenir au moins 8 caractères',
  })
  password: string;

  @ApiProperty({ example: 'John' })
  @IsString()
  @IsNotEmpty()
  firstName: string;

  @ApiProperty({ example: 'Doe' })
  @IsString()
  @IsNotEmpty()
  lastName: string;

  @ApiProperty({ example: 'fr', enum: ['fr', 'ar', 'en'] })
  @IsIn(['fr', 'ar', 'en'])
  preferredLanguage: 'fr' | 'ar' | 'en';

  @ApiPropertyOptional({
    example: 'My Trade Name',
    description: 'Trade name of the business',
  })
  @IsString()
  @IsOptional()
  businessName?: string;

  @ApiProperty({ example: 'TRANSITAIRE', enum: ['TRANSITAIRE'] })
  @IsIn(['TRANSITAIRE'])
  providerType: 'TRANSITAIRE';

  @ApiPropertyOptional({
    example: '12345678',
    description: 'Commercial registration number',
  })
  @IsString()
  @IsOptional()
  registrationNumber?: string;

  @ApiPropertyOptional({ example: 'PAT-98765', description: 'Patente number' })
  @IsString()
  @IsOptional()
  patenteNumber?: string;

  @ApiPropertyOptional({ example: 'Tunis', description: 'Address' })
  @IsString()
  @IsOptional()
  address?: string;

  @ApiPropertyOptional({
    example: 'TrustMove SARL',
    description:
      'Company name (required for new TRANSITAIRE registrations; falls back to businessName)',
  })
  @IsString()
  @IsOptional()
  companyName?: string;

  @ApiPropertyOptional({
    example: 'Ahmed Ben Ali',
    description: "Legal representative's full name",
  })
  @IsString()
  @IsOptional()
  legalRepresentativeName?: string;

  @ApiPropertyOptional({
    example: '123456789',
    description: 'Tax identification number',
  })
  @IsString()
  @IsOptional()
  taxIdentificationNumber?: string;

  @ApiPropertyOptional({
    example: 'https://example.com',
    description: 'Company website',
  })
  @IsString()
  @IsOptional()
  website?: string;

  @ApiPropertyOptional({
    example: 'Transit and customs clearance company',
    description: 'Professional/company description',
  })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiProperty({
    type: [String],
    example: ['transit', 'customs'],
    description: 'Service codes',
  })
  @IsString({ each: true })
  services: string[];

  @ApiProperty({
    type: [String],
    example: ['Tunis', 'Sousse'],
    description: 'Operating zones',
  })
  @IsString({ each: true })
  zones: string[];
}

export class LoginDto {
  @ApiProperty({
    example: 'user@example.com',
    description: 'Email or phone number',
  })
  @IsString()
  @IsNotEmpty({ message: 'Identifiant requis' })
  identifier: string;

  @ApiProperty({ example: 'Password1' })
  @IsString()
  @IsNotEmpty({ message: 'Mot de passe requis' })
  password: string;
}

export class RefreshDto {
  @ApiPropertyOptional({ example: 'eyJ...' })
  @IsString()
  @IsOptional()
  refreshToken?: string;
}

export class LogoutDto {
  @ApiProperty({
    example: 'eyJ...',
    description: 'Current refresh token to revoke',
  })
  @IsString()
  @IsNotEmpty()
  refreshToken: string;
}

export class ForgotPasswordDto {
  @ApiProperty({
    example: 'user@example.com',
    description: 'Email or phone number',
  })
  @IsString()
  identifier: string;
}

export class ResetPasswordDto {
  @ApiProperty({
    example: 'eyJhbGciOi...',
    description: 'Recovery access token from the Supabase reset link',
  })
  @IsString()
  @IsOptional()
  accessToken?: string;

  @ApiPropertyOptional({
    example: 'eyJhbGciOi...',
    description: 'Deprecated alias for accessToken',
  })
  @IsString()
  @IsOptional()
  token?: string;

  @ApiProperty({ example: 'NewPassword1' })
  @IsString()
  @MinLength(8)
  newPassword: string;
}

export class MeResponse {
  @ApiProperty()
  id: string;

  @ApiProperty()
  email: string;

  @ApiProperty()
  phone: string | null;

  @ApiProperty()
  firstName: string;

  @ApiProperty()
  lastName: string;

  @ApiProperty()
  fullName: string;

  @ApiProperty()
  role: string;

  @ApiProperty({ type: [String] })
  roles: string[];

  @ApiProperty()
  status: string;

  @ApiProperty()
  isActive: boolean;

  @ApiProperty()
  preferredLanguage: string;

  @ApiProperty()
  lastLoginAt: Date | null;

  @ApiProperty()
  emailVerifiedAt: Date | null;

  @ApiProperty()
  phoneVerifiedAt: Date | null;
}

export class TokenResponse {
  @ApiProperty()
  access_token: string;

  @ApiProperty()
  refresh_token: string;

  @ApiProperty()
  expires_in: number;

  @ApiProperty({ type: MeResponse })
  user: MeResponse;
}

export class GoogleLoginDto {
  @IsString()
  @IsNotEmpty()
  idToken: string;

  @IsOptional()
  @IsIn(['CLIENT', 'TRANSITAIRE'])
  role?: 'CLIENT' | 'TRANSITAIRE';

  @IsOptional()
  @IsString()
  @Matches(PHONE_REGEX, { message: 'Format de téléphone invalide' })
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  firstName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  lastName?: string;

  @IsOptional()
  @IsIn(['fr', 'ar', 'en'])
  preferredLanguage?: 'fr' | 'ar' | 'en';
}
