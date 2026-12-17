import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiQuery,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { JwtAuthGuard, Public } from '../../common/guards/jwt-auth.guard.js';
import { WhatsAppService } from './whatsapp.service.js';
import { WhatsAppContactResponse } from './dto.js';

@ApiTags('WhatsApp')
@Controller('whatsapp')
@Public()
export class WhatsAppController {
  constructor(private whatsapp: WhatsAppService) {}

  @Get('contact')
  @ApiOperation({ summary: 'Get WhatsApp contact info' })
  @ApiQuery({ name: 'locale', enum: ['fr', 'ar', 'en'], required: false })
  @ApiQuery({ name: 'reference', type: String, required: false })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'WhatsApp contact info' })
  async getContact(
    @Query('locale') locale?: string,
    @Query('reference') reference?: string,
  ): Promise<WhatsAppContactResponse> {
    return this.whatsapp.getContact(locale, reference);
  }
}
