import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { CombinedAuthGuard } from '../auth/combined-auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { SessionUser } from '../auth/session.service.js';
import { InsightsService } from './insights.service.js';
import { OverviewService } from './overview.service.js';

@Controller()
@UseGuards(CombinedAuthGuard)
export class OverviewController {
  constructor(
    private readonly overview: OverviewService,
    private readonly insights: InsightsService,
  ) {}

  @Get('outlets/:outletId/overview')
  getOverview(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string) {
    return this.overview.getOverview(user.tenantId, outletId);
  }

  @Get('outlets/:outletId/insights')
  getInsights(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string) {
    return this.insights.getInsights(user.tenantId, outletId);
  }
}
