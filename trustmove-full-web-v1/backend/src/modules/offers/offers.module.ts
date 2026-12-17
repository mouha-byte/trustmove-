import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { OffersService } from './offers.service.js';
import { OffersController } from './offers.controller.js';
import { ExecutionDossiersModule } from '../execution-dossiers/execution-dossiers.module.js';

@Module({
  imports: [ScheduleModule.forRoot(), ExecutionDossiersModule],
  providers: [OffersService],
  controllers: [OffersController],
  exports: [OffersService],
})
export class OffersModule {}
