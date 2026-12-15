import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FloorPlanModule } from '../floor-plan/floor-plan.module.js';
import { OverviewController } from './overview.controller.js';
import { InsightsService } from './insights.service.js';
import { OverviewService } from './overview.service.js';

@Module({
  imports: [AuthModule, FloorPlanModule],
  controllers: [OverviewController],
  providers: [OverviewService, InsightsService],
})
export class OverviewModule {}
