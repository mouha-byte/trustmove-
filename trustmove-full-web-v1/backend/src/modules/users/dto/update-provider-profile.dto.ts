import {
  IsOptional,
  IsString,
  IsEmail,
  IsArray,
  IsUrl,
  ArrayMaxSize,
  MaxLength,
  Matches,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Allowlist DTO for PATCH /users/me/provider-profile (TRANSITAIRE only).
 *
 * Deliberately excluded — these are verification/legal fields managed by the
 * admin review workflow or internal metadata, never by self-service editing:
 *   commercialRegisterNo, patenteNo, taxIdentificationNumber, providerType,
 *   verificationStatus, verificationReason, decidedAt, decidedBy,
 *   registrationFeeRequired/Paid, description (stores the zones/services/
 *   operations JSON meta — a free-text value would corrupt it), userId, id.
 * The global ValidationPipe rejects any property not declared here.
 */
export class UpdateProviderProfileDto {
  @ApiPropertyOptional({ description: 'Legal name — also sets trade_name' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  company?: string;

  @ApiPropertyOptional({ description: 'Trade name (overrides company-derived value)' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  tradeName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  companyName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  legalRepresentativeName?: string;

  @ApiPropertyOptional({ description: 'Business contact phone' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  @Matches(/^\+?[0-9][0-9\s\-().]{4,49}$/, {
    message: 'contactPhone: format de téléphone invalide',
  })
  contactPhone?: string;

  @ApiPropertyOptional({ description: 'Business contact email' })
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  contactEmail?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: false })
  @MaxLength(255)
  website?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(50)
  zones?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(50)
  services?: string[];

  @ApiPropertyOptional({ type: [String], enum: ['import', 'export'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(10)
  operations?: string[];
}
