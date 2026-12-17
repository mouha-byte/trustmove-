import { Module } from '@nestjs/common';
import { WhatsAppController } from './whatsapp.controller.js';
import { WhatsAppService } from './whatsapp.service.js';
import { WhatsAppConfigService } from './whatsapp-config.service.js';

@Module({
  controllers: [WhatsAppController],
  providers: [WhatsAppService, WhatsAppConfigService],
  exports: [WhatsAppService, WhatsAppConfigService],
})
export class WhatsAppModule {}
