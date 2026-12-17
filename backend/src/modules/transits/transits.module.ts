import { Module } from '@nestjs/common';
import { TransitsService } from './transits.service.js';
import { TransitsController } from './transits.controller.js';

@Module({
  providers: [TransitsService],
  controllers: [TransitsController],
  exports: [TransitsService],
})
export class TransitsModule {}
