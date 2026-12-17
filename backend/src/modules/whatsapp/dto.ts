import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class WhatsAppContactResponse {
  @ApiProperty()
  phone: string;

  @ApiProperty()
  whatsappUrl: string;

  @ApiProperty()
  message: string;

  @ApiProperty({ enum: ['fr', 'ar', 'en'] })
  locale: string;

  @ApiPropertyOptional()
  reference?: string;

  @ApiProperty()
  subject: string;

  @ApiProperty()
  businessHours: boolean;

  @ApiPropertyOptional()
  offlineMessage?: string;

  @ApiPropertyOptional({ description: 'Reception opening hour (0-23)' })
  openHour?: number;

  @ApiPropertyOptional({ description: 'Reception closing hour (0-24)' })
  closeHour?: number;

  @ApiPropertyOptional({ description: 'Working days (0=Sunday … 6=Saturday)' })
  workingDays?: number[];
}
