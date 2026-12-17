import { IsString, IsOptional, IsInt, Min, Max } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateDossierStageDto {
  @ApiProperty({ example: 3, description: 'Stage number (1-11)' })
  @IsInt()
  @Min(1)
  @Max(11)
  stageNumber: number;

  @ApiPropertyOptional({ example: 'Stage completed successfully' })
  @IsString()
  @IsOptional()
  remarks?: string;

  @ApiPropertyOptional({ example: 'Document missing' })
  @IsString()
  @IsOptional()
  exception?: string;

  @ApiPropertyOptional({
    example: 'provisional',
    description: 'Outcome for stages that allow it (e.g. step 5)',
  })
  @IsString()
  @IsOptional()
  outcome?: string;
}

export class DossierResponse {
  @ApiProperty()
  id: string;

  @ApiProperty()
  reference: string;

  @ApiProperty()
  transitId: string;

  @ApiProperty()
  offerId: string;

  @ApiProperty()
  clientId: string;

  @ApiProperty()
  providerId: string;

  @ApiProperty()
  status: string;

  @ApiProperty()
  currentStage: number;

  @ApiProperty()
  totalStages: number;

  @ApiProperty()
  acceptedAt: Date | null;

  @ApiProperty()
  closedAt: Date | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}
