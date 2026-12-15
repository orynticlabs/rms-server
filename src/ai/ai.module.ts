import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FloorPlanModule } from '../floor-plan/floor-plan.module.js';
import { AiController } from './ai.controller.js';

@Module({
  imports: [AuthModule, FloorPlanModule],
  controllers: [AiController],
})
export class AiModule {}
