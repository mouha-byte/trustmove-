import {
  IsString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsIn,
  IsPositive,
  IsUUID,
  IsEnum,
  MaxLength,
  IsNumberString,
  IsBoolean,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type {
  PaymentType,
  PaymentStatus,
  RequestType,
} from '../../../database/supabase.service.js';

export class CreatePaymentDto {
  @ApiProperty({ enum: ['TRANSIT'] })
  @IsEnum(['TRANSIT'], { message: 'Type de requête invalide' })
  @IsNotEmpty()
  requestType: RequestType;

  @ApiProperty({ example: 'uuid-request-id' })
  @IsString()
  @IsNotEmpty()
  @IsUUID()
  requestId: string;

  @ApiProperty({ example: 'uuid-offer-id' })
  @IsString()
  @IsNotEmpty()
  @IsUUID()
  offerId: string;

  @ApiProperty({
    example: 1500.0,
    description: 'Payment amount in major units (e.g., TND)',
  })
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

  @ApiProperty({ enum: ['ONLINE', 'LOCAL'] })
  @IsEnum(['ONLINE', 'LOCAL'], { message: 'Type de paiement invalide' })
  type: PaymentType;

  @ApiPropertyOptional({
    example: 'idempotency-key-123',
    description: 'Client-provided idempotency key',
  })
  @IsString()
  @IsOptional()
  @MaxLength(100, {
    message: "La clé d'idempotence ne peut pas dépasser 100 caractères",
  })
  idempotencyKey?: string;

  @ApiPropertyOptional({ example: 'Payment notes' })
  @IsString()
  @IsOptional()
  @MaxLength(500, {
    message: 'Les notes ne peuvent pas dépasser 500 caractères',
  })
  notes?: string;
}

export class WebhookPaymentDto {
  @ApiProperty({ example: 'TM-P-XXXX' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100, {
    message: 'La référence ne peut pas dépasser 100 caractères',
  })
  reference: string;

  @ApiProperty({ example: 'SUCCESS' })
  @IsString()
  @IsNotEmpty()
  @IsIn(
    [
      'SUCCESS',
      'FAILED',
      'PENDING',
      'CANCELLED',
      'CANCELED',
      'REFUNDED',
      'EXPIRED',
    ],
    { message: 'Statut de webhook invalide' },
  )
  status: string;

  @ApiPropertyOptional({ example: 'webhook-signature' })
  @IsString()
  @IsOptional()
  signature?: string;

  @ApiPropertyOptional({ example: 'konnect' })
  @IsString()
  @IsOptional()
  @MaxLength(50, {
    message: 'Le fournisseur ne peut pas dépasser 50 caractères',
  })
  provider?: string;

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  payload?: any;
}

export class ConfirmLocalPaymentDto {
  @ApiProperty({ example: 'COMPLETED' })
  @IsEnum(['COMPLETED', 'CANCELLED', 'FAILED'], {
    message: 'Statut de paiement invalide',
  })
  status: PaymentStatus;

  @ApiPropertyOptional({ example: 'Manual validation notes' })
  @IsString()
  @IsOptional()
  @MaxLength(500, {
    message: 'Les notes ne peuvent pas dépasser 500 caractères',
  })
  notes?: string;
}

export class ReconcilePaymentsDto {
  @ApiPropertyOptional({
    example: '2024-01-01T00:00:00Z',
    description: 'Start date for reconciliation',
  })
  @IsString()
  @IsOptional()
  startDate?: string;

  @ApiPropertyOptional({
    example: '2024-01-31T23:59:59Z',
    description: 'End date for reconciliation',
  })
  @IsString()
  @IsOptional()
  endDate?: string;

  @ApiPropertyOptional({
    example: 'konnect',
    description: 'Filter by provider',
  })
  @IsString()
  @IsOptional()
  @MaxLength(50)
  provider?: string;
}

export class CancelPaymentDto {
  @ApiPropertyOptional({
    example: 'Customer requested cancellation',
    description: 'Reason for cancellation',
  })
  @IsString()
  @IsOptional()
  @MaxLength(500, { message: 'La raison ne peut pas dépasser 500 caractères' })
  reason?: string;
}
