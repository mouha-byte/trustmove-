import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsIn,
  MaxLength,
  Length,
  Matches,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { AccountStatus } from '../../../database/supabase.service.js';

export class UpdateSettingDto {
  @ApiProperty({
    example: 'trustmove_commission_percent',
    description: 'Setting key',
  })
  @IsString()
  @IsNotEmpty()
  key: string;

  @ApiProperty({ example: '10', description: 'Setting value (string)' })
  @IsString()
  @IsNotEmpty()
  value: string;

  @ApiPropertyOptional({ example: 'Commission percentage for TrustMove' })
  @IsOptional()
  @IsString()
  description?: string;
}

export class DecideProviderVerificationDto {
  @ApiProperty({ example: 'uuid-user-id', description: 'Provider user ID' })
  @IsString()
  @IsNotEmpty()
  userId: string;

  @ApiProperty({
    enum: ['APPROVED', 'REJECTED', 'PENDING'],
    description: 'Verification decision',
  })
  @IsIn(['APPROVED', 'REJECTED', 'PENDING'])
  status: 'APPROVED' | 'REJECTED' | 'PENDING';

  @ApiPropertyOptional({ example: 'Documents conformes' })
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiPropertyOptional({
    example: 'Validation exceptionnelle validée par la direction',
    description:
      "Justification obligatoire pour une approbation exceptionnelle SUPER_ADMIN : contourne le blocage documentaire sans modifier les statuts des documents. Réservé au statut APPROVED.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  overrideReason?: string;
}

export class ValidateDocumentDto {
  @ApiProperty({ example: 'uuid-user-id', description: 'Provider user ID' })
  @IsString()
  @IsNotEmpty()
  userId: string;

  @ApiProperty({
    example: 'PATENTE',
    description: 'Document type (PATENTE, REGISTRE_COMMERCE, etc.)',
  })
  @IsString()
  @IsNotEmpty()
  documentType: string;

  @ApiProperty({
    enum: ['ACTIVE', 'SUSPENDED', 'DISABLED'],
    description: 'New account status',
  })
  @IsIn(['ACTIVE', 'SUSPENDED', 'DISABLED'])
  status: AccountStatus;

  @ApiPropertyOptional({ example: "Patente validée jusqu'à 2025" })
  @IsOptional()
  @IsString()
  notes?: string;
}

export class SetUserPasswordDto {
  @ApiProperty({ description: 'New password (8+ characters, letters and digits)' })
  @IsString()
  @Length(8, 128, {
    message: 'Le mot de passe doit contenir au moins 8 caractères',
  })
  @Matches(/^(?=.*[A-Za-z])(?=.*\d)/, {
    message: 'Le mot de passe doit contenir des lettres et des chiffres',
  })
  password: string;
}
