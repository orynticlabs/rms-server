import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FloorPlanModule } from '../floor-plan/floor-plan.module.js';
import { CashierShiftsService } from './cashier-shifts.service.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';

@Module({
  imports: [AuthModule, FloorPlanModule],
  controllers: [PaymentsController],
  providers: [PaymentsService, CashierShiftsService],
})
export class PaymentsModule {}
