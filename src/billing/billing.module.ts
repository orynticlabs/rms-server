import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FloorPlanModule } from '../floor-plan/floor-plan.module.js';
import { BillingController } from './billing.controller.js';
import { BillingRulesService } from './billing-rules.service.js';
import { BillingService } from './billing.service.js';

@Module({
  imports: [AuthModule, FloorPlanModule],
  controllers: [BillingController],
  providers: [BillingRulesService, BillingService],
})
export class BillingModule {}
