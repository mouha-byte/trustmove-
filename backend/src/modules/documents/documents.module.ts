import { Module } from '@nestjs/common';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';
import { DocumentAccessService } from './document-access.service.js';

@Module({
  controllers: [DocumentsController],
  providers: [DocumentsService, DocumentAccessService],
  exports: [DocumentsService],
})
export class DocumentsModule {}
