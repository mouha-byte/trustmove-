import {
  IsString,
  IsNotEmpty,
  IsIn,
  IsOptional,
  IsUUID,
  IsEnum,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';

export enum DocumentContextType {
  INDEPENDENT = 'independent',
  REQUEST = 'request',
  PROVIDER = 'provider',
  OFFER = 'offer',
  EXECUTION = 'execution',
}

export class DocumentUploadDto {
  @ApiProperty({
    example: 'commercial_invoice',
    description:
      'Document category/code — must match a document_types.code (provider-applicable types for context=provider)',
  })
  @IsString()
  @IsNotEmpty()
  // Any configured document_types code is accepted; the service resolves the
  // type id and falls back to 'other' for codes outside the context scope.
  // The pattern keeps the value safe for storage paths and DB columns.
  @Matches(/^[a-z0-9][a-z0-9_-]{0,62}$/, {
    message: 'Catégorie de document invalide',
  })
  category: string;

  @ApiPropertyOptional({
    enum: DocumentContextType,
    description: 'Business context for the document',
    example: DocumentContextType.REQUEST,
  })
  @IsEnum(DocumentContextType, { message: 'Contexte de document invalide' })
  @IsOptional()
  context?: DocumentContextType = DocumentContextType.INDEPENDENT;

  @ApiPropertyOptional({
    example: 'uuid-request-id',
    description: 'Required when context is "request"',
  })
  @IsString()
  @IsOptional()
  @IsUUID()
  @ValidateIf((o) => o.context === DocumentContextType.REQUEST)
  requestId?: string;

  @ApiPropertyOptional({
    example: 'TRANSIT',
    enum: ['TRANSIT'],
    description: 'Request type (required when context is "request")',
  })
  @IsIn(['TRANSIT'], { message: 'Type de requête invalide' })
  @IsOptional()
  @ValidateIf((o) => o.context === DocumentContextType.REQUEST)
  requestType?: 'TRANSIT';

  @ApiPropertyOptional({
    example: 'uuid-provider-profile-id',
    description:
      'Optional when context is "provider"; the authenticated user\'s own profile is used when omitted',
  })
  @IsString()
  @IsOptional()
  @IsUUID()
  @ValidateIf((o) => o.context === DocumentContextType.PROVIDER)
  providerProfileId?: string;

  @ApiPropertyOptional({
    example: 'uuid-offer-id',
    description: 'Required when context is "offer"',
  })
  @IsString()
  @IsOptional()
  @IsUUID()
  @ValidateIf((o) => o.context === DocumentContextType.OFFER)
  offerId?: string;

  @ApiPropertyOptional({
    example: 'uuid-execution-file-id',
    description: 'Required when context is "execution"',
  })
  @IsString()
  @IsOptional()
  @IsUUID()
  @ValidateIf((o) => o.context === DocumentContextType.EXECUTION)
  executionFileId?: string;
}

export class DocumentVerificationDto {
  @ApiProperty({
    enum: ['approved', 'rejected', 'expired', 'pending'],
    example: 'approved',
    description:
      'Verification decision. Rejected requires a non-empty reason; pending resets the review.',
  })
  @IsString()
  @IsNotEmpty()
  @IsIn(['approved', 'rejected', 'expired', 'pending'])
  status: 'approved' | 'rejected' | 'expired' | 'pending';

  @ApiPropertyOptional({
    example: 'Document valid and complete',
    description: 'Reason for approval/rejection',
  })
  @IsString()
  @IsOptional()
  @MaxLength(1000)
  reason?: string;
}

export class DocumentResponse {
  @ApiProperty()
  id: string;

  @ApiProperty()
  originalName: string;

  @ApiProperty()
  mimeType: string;

  @ApiProperty()
  size: number;

  @ApiProperty()
  category: string;

  @ApiPropertyOptional()
  url?: string;

  @ApiPropertyOptional()
  requestId?: string;

  @ApiPropertyOptional()
  providerProfileId?: string;

  @ApiPropertyOptional()
  offerId?: string;

  @ApiPropertyOptional()
  executionFileId?: string;

  @ApiProperty()
  isValid: boolean;

  @ApiPropertyOptional()
  verificationStatus?: string;

  @ApiPropertyOptional()
  verificationReason?: string;

  @ApiProperty()
  createdAt: Date;
}

export class DocumentListQueryDto {
  @ApiPropertyOptional({ enum: DocumentContextType })
  @IsEnum(DocumentContextType, { message: 'Contexte invalide' })
  @IsOptional()
  context?: DocumentContextType;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @IsUUID()
  requestId?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @IsUUID()
  providerProfileId?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @IsUUID()
  offerId?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @IsUUID()
  executionFileId?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  category?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  verificationStatus?: string;
}