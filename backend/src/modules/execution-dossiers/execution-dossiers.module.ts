import { Module } from '@nestjs/common';
import { ExecutionDossiersController } from './execution-dossiers.controller.js';
import { ExecutionDossiersService } from './execution-dossiers.service.js';

@Module({
  controllers: [ExecutionDossiersController],
  providers: [ExecutionDossiersService],
  exports: [ExecutionDossiersService],
})
export class ExecutionDossiersModule {}
