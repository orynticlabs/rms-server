import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { CombinedAuthGuard } from '../auth/combined-auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { SessionUser } from '../auth/session.service.js';
import { PermissionsService } from '../floor-plan/permissions.service.js';
import { VoiceSettingsService } from './voice-settings.service.js';

@Controller('tenants/current')
@UseGuards(CombinedAuthGuard)
export class SettingsController {
  constructor(
    private readonly voice: VoiceSettingsService,
    private readonly permissions: PermissionsService,
  ) {}

  @Get('voice-settings')
  getVoiceSettings(@CurrentUser() user: SessionUser) {
    return this.voice.get(user.tenantId);
  }

  @Put('voice-settings')
  async updateVoiceSettings(@CurrentUser() user: SessionUser, @Body() body: Record<string, unknown>) {
    await this.permissions.assertAnyOutletPermission(user.id, user.tenantId, 'outlets:manage');
    return this.voice.update(user.tenantId, body ?? {});
  }
}
