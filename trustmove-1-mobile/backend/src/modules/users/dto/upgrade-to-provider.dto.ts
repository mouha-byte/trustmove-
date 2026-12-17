import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsArray,
  MaxLength,
  ArrayMaxSize,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * POST /users/me/upgrade-to-provider — authenticated CLIENT → provider
 * upgrade. Identity fields (email, phone, password, name) are NEVER taken
 * from this DTO: they stay owned by the existing users row. Business contact
 * fields are likewise sourced from users.email / users.phone, not the client.
 */
export class UpgradeToProviderDto {
  @ApiProperty({ description: 'Provider type code (e.g. TRANSITAIRE)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  providerType!: string;

  @ApiProperty({ description: 'Company / legal name (required)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  companyName!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  tradeName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  legalRepresentativeName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  taxIdentificationNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  website?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  address?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  zones?: string[];
}
