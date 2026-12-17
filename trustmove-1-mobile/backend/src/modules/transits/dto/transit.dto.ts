import {
  IsString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsIn,
  IsInt,
  IsArray,
  IsUUID,
  ArrayMaxSize,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { TransitStep } from '../../../database/supabase.service.js';

export class CreateTransitDto {
  @ApiProperty({ example: 'Chine', description: 'Country of origin' })
  @IsString()
  @IsNotEmpty()
  origin: string;

  @ApiProperty({ example: 'Tunisie', description: 'Destination country' })
  @IsString()
  @IsNotEmpty()
  destination: string;

  @ApiProperty({
    example: 'Port de Rades',
    description: 'Port or airport of arrival',
  })
  @IsString()
  @IsNotEmpty()
  portAirport: string;

  @ApiProperty({ example: 10000, description: 'Commercial value of goods' })
  @IsNumber({ maxDecimalPlaces: 4 })
  @Type(() => Number)
  commercialValue: number;

  @ApiPropertyOptional({ example: 'TND', default: 'TND' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({
    example: 9500,
    description: 'Invoice value (if different)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Type(() => Number)
  invoiceValue?: number;

  @ApiProperty({ example: 'Électronique', description: 'Type of goods' })
  @IsString()
  @IsNotEmpty()
  goodsType: string;

  @ApiPropertyOptional({ example: 'Marchandises fragiles' })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ example: 'Smartphones et accessoires' })
  @IsOptional()
  @IsString()
  goodsDescription?: string;

  @ApiPropertyOptional({ example: 500 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Type(() => Number)
  goodsQuantity?: number;

  @ApiPropertyOptional({ example: 'units' })
  @IsOptional()
  @IsString()
  goodsUnit?: string;

  @ApiPropertyOptional({ example: 'FAC-2024-001' })
  @IsOptional()
  @IsString()
  invoiceNumber?: string;

  @ApiPropertyOptional({ example: 'Shenzhen, Chine' })
  @IsOptional()
  @IsString()
  originAddress?: string;

  @ApiPropertyOptional({ example: 'Port de Rades' })
  @IsOptional()
  @IsString()
  destinationAddress?: string;

  @ApiPropertyOptional({
    example: 1,
    description: 'locations.id for the Tunisian-side origin point',
  })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  originLocationId?: number;

  @ApiPropertyOptional({
    example: 1,
    description: 'locations.id for the Tunisian-side destination point',
  })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  destinationLocationId?: number;

  @ApiPropertyOptional({
    example: 'portRades',
    description: 'Client-side place identifier kept in metadata',
  })
  @IsOptional()
  @IsString()
  originPlaceId?: string;

  @ApiPropertyOptional({ example: 'portRades' })
  @IsOptional()
  @IsString()
  destinationPlaceId?: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'IDs of documents previously uploaded via POST /documents/upload without a requestId. They are linked to the created request.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('4', { each: true })
  documentIds?: string[];
}

export class UpdateTransitStepDto {
  @ApiProperty({
    enum: [
      'CREATED',
      'DOCUMENTS_SUBMITTED',
      'DOCUMENTS_VERIFIED',
      'VISIT_SCHEDULED',
      'VISIT_COMPLETED',
      'ADMISSIBLE_CONFORME',
      'DUTIES_CALCULATED',
      'PAYMENT_PENDING',
      'PAYMENT_COMPLETED',
      'RELEASED',
      'CLOSED',
    ],
    description: 'Next step (must follow 11-step workflow order)',
  })
  @IsIn([
    'CREATED',
    'DOCUMENTS_SUBMITTED',
    'DOCUMENTS_VERIFIED',
    'VISIT_SCHEDULED',
    'VISIT_COMPLETED',
    'ADMISSIBLE_CONFORME',
    'DUTIES_CALCULATED',
    'PAYMENT_PENDING',
    'PAYMENT_COMPLETED',
    'RELEASED',
    'CLOSED',
  ])
  step: TransitStep;

  @ApiPropertyOptional({ example: 'Visite douanière terminée' })
  @IsOptional()
  @IsString()
  notes?: string;
}
