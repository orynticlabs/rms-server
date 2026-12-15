import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FloorPlanModule } from '../floor-plan/floor-plan.module.js';
import { SettingsController } from './settings.controller.js';
import { VoiceSettingsService } from './voice-settings.service.js';

@Module({
  imports: [AuthModule, FloorPlanModule],
  controllers: [SettingsController],
  providers: [VoiceSettingsService],
})
export class SettingsModule {}
