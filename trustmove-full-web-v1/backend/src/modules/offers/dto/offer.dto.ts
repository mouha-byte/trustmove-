import {
  IsString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsArray,
  ValidateNested,
  IsPositive,
  Min,
  Max,
  IsUUID,
  IsEnum,
  IsInt,
  IsBoolean,
  MaxLength,
  ArrayMaxSize,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { RequestType } from '../../../database/supabase.service.js';

class OfferFeeDto {
  @ApiProperty({ example: 'Transport fees', description: 'Fee label' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200, { message: 'Le label ne peut pas dépasser 200 caractères' })
  label: string;

  @ApiProperty({ example: 150.0, description: 'Fee amount' })
  @IsNumber(
    { maxDecimalPlaces: 4 },
    { message: 'Le montant doit être un nombre' },
  )
  @IsPositive({ message: 'Le montant doit être positif' })
  @Type(() => Number)
  amount: number;

  @ApiPropertyOptional({ example: 'TND' })
  @IsString()
  @IsOptional()
  @MaxLength(3, { message: 'Le code devise doit faire 3 caractères' })
  currency?: string;
}

class OfferInclusionDto {
  @ApiPropertyOptional({
    example: 'inclusion-item-uuid',
    description: 'Inclusion item ID',
  })
  @IsString()
  @IsOptional()
  @IsUUID()
  inclusionItemId?: string;

  @ApiProperty({ example: 'Customs clearance', description: 'Inclusion label' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200, { message: 'Le label ne peut pas dépasser 200 caractères' })
  label: string;

  @ApiProperty({ example: true, description: 'Whether included' })
  @IsBoolean()
  @IsOptional()
  included?: boolean;
}

export class CreateOfferDto {
  @ApiProperty({ enum: ['TRANSIT'] })
  @IsEnum(['TRANSIT'], { message: 'Type de requête invalide' })
  @IsNotEmpty()
  requestType: RequestType;

  @ApiProperty({ example: 'uuid-request-id' })
  @IsString()
  @IsNotEmpty()
  @IsUUID()
  requestId: string;

  @ApiProperty({ example: 1500.0, description: 'Total offer amount' })
  @IsNumber(
    { maxDecimalPlaces: 4 },
    { message: 'Le montant doit être un nombre' },
  )
  @IsPositive({ message: 'Le montant doit être positif' })
  @Type(() => Number)
  amount: number;

  @ApiPropertyOptional({ example: 'TND' })
  @IsString()
  @IsOptional()
  @MaxLength(3, { message: 'Le code devise doit faire 3 caractères' })
  currency?: string;

  @ApiPropertyOptional({
    example: 5,
    description: 'Estimated service duration in days',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'La durée doit être un nombre entier' })
  @Min(1, { message: "La durée doit être d'au moins 1 jour" })
  @Max(365, { message: 'La durée ne peut pas dépasser 365 jours' })
  serviceDurationDays?: number;

  @ApiPropertyOptional({ type: [OfferFeeDto], description: 'Fee breakdown' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OfferFeeDto)
  fees?: OfferFeeDto[];

  @ApiPropertyOptional({
    type: [OfferInclusionDto],
    description: 'Included/excluded services',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OfferInclusionDto)
  inclusions?: OfferInclusionDto[];

  @ApiPropertyOptional({
    type: [String],
    description:
      'IDs of provider documents previously uploaded via POST /documents/upload without a requestId. They are attached to the created offer.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('4', { each: true })
  documentIds?: string[];

  @ApiPropertyOptional({ example: 'Additional remarks' })
  @IsString()
  @IsOptional()
  @MaxLength(2000, {
    message: 'Les notes ne peuvent pas dépasser 2000 caractères',
  })
  notes?: string;
}

export class SelectOfferDto {
  @ApiProperty({ example: 'uuid-offer-id' })
  @IsString()
  @IsNotEmpty()
  @IsUUID()
  offerId: string;
}

export class OfferResponse {
  @ApiProperty()
  id: string;

  @ApiProperty()
  requestType: string;

  @ApiProperty()
  requestId: string;

  @ApiProperty()
  providerId: string;

  @ApiProperty()
  amount: number;

  @ApiProperty()
  currency: string;

  @ApiProperty()
  status: string;

  @ApiProperty()
  validUntil: Date;

  @ApiProperty()
  selectedAt: Date | null;

  @ApiProperty()
  notes: string | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({ type: [Object] })
  fees: any[];

  @ApiProperty({ type: [Object] })
  inclusions: any[];
}
