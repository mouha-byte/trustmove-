import {
  IsOptional,
  IsString,
  IsIn,
  IsDateString,
  MaxLength,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Allowlist DTO for PATCH /users/me. The global ValidationPipe runs with
 * whitelist + forbidNonWhitelisted, so any property not declared here is
 * rejected — role, status, password_hash, verification flags, ids and every
 * other sensitive column can never reach the update payload.
 */
export class UpdateProfileDto {
  @ApiPropertyOptional({ description: 'First name (unicode letters allowed)' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @ApiPropertyOptional({ description: 'Last name (unicode letters allowed)' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  lastName?: string;

  @ApiPropertyOptional({
    description: 'Full name — split into first/last unless firstName/lastName given',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  fullName?: string;

  @ApiPropertyOptional({
    description: 'Company name (CLIENT role only → client_profiles.company_name)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  companyName?: string;

  @ApiPropertyOptional({
    description:
      'Client type code from client_types (CLIENT role only → client_type_id)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  clientType?: string;

  @ApiPropertyOptional({ enum: ['fr', 'ar', 'en'] })
  @IsOptional()
  @IsIn(['fr', 'ar', 'en'])
  preferredLanguage?: string;

  @ApiPropertyOptional({ description: 'Date of birth (YYYY-MM-DD, not future)' })
  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;
}
