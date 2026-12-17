import { Module } from '@nestjs/common';
import { TrackingController } from './tracking.controller.js';
import { ExecutionDossiersModule } from '../execution-dossiers/execution-dossiers.module.js';

@Module({
  imports: [ExecutionDossiersModule],
  controllers: [TrackingController],
})
export class TrackingModule {}
