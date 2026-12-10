import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FloorPlanModule } from '../floor-plan/floor-plan.module.js';
import { KitchenController } from './kitchen.controller.js';
import { StationsService } from './stations.service.js';
import { TicketsService } from './tickets.service.js';

@Module({
  imports: [AuthModule, FloorPlanModule],
  controllers: [KitchenController],
  providers: [StationsService, TicketsService],
  exports: [TicketsService],
})
export class KitchenModule {}
