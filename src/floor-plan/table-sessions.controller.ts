import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { CombinedAuthGuard } from '../auth/combined-auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { SessionUser } from '../auth/session.service.js';
import { ApiException } from '../common/envelope/api.exception.js';
import { TableSessionsService } from './table-sessions.service.js';

@Controller()
@UseGuards(CombinedAuthGuard)
export class TableSessionsController {
  constructor(private readonly sessions: TableSessionsService) {}

  @Post('outlets/:outletId/tables/:tableId/sessions')
  openSession(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('tableId') tableId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.sessions.openSession(user.tenantId, outletId, tableId, {
      guestCount: typeof body?.guestCount === 'number' ? body.guestCount : undefined,
      waiterUserId: typeof body?.waiterUserId === 'string' ? body.waiterUserId : undefined,
      source: typeof body?.source === 'string' ? (body.source as never) : undefined,
      notes: typeof body?.notes === 'string' ? body.notes : undefined,
    });
  }

  @Get('outlets/:outletId/tables/:tableId/sessions/active')
  getActiveSession(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Param('tableId') tableId: string) {
    return this.sessions.getActiveSession(user.tenantId, outletId, tableId);
  }

  @Get('outlets/:outletId/tables/:tableId/sessions/history')
  getSessionHistory(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Param('tableId') tableId: string) {
    return this.sessions.getSessionHistory(user.tenantId, outletId, tableId);
  }

  @Patch('outlets/:outletId/sessions/:sessionId')
  updateSession(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('sessionId') sessionId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.sessions.updateSession(user.tenantId, outletId, sessionId, {
      guestCount: typeof body?.guestCount === 'number' ? body.guestCount : undefined,
      notes: typeof body?.notes === 'string' ? body.notes : undefined,
      waiterUserId: body?.waiterUserId === null ? null : typeof body?.waiterUserId === 'string' ? body.waiterUserId : undefined,
      billState: typeof body?.billState === 'string' ? (body.billState as never) : undefined,
    });
  }

  @Post('outlets/:outletId/sessions/:sessionId/close')
  closeSession(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Param('sessionId') sessionId: string) {
    return this.sessions.closeSession(user.tenantId, outletId, sessionId);
  }

  @Post('outlets/:outletId/sessions/:sessionId/transfer')
  transferSession(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('sessionId') sessionId: string,
    @Body() body: { toTableId?: unknown; reason?: unknown },
  ) {
    if (typeof body?.toTableId !== 'string') throw new ApiException(400, 'INVALID_INPUT', 'toTableId is required.');
    return this.sessions.transferSession(
      user.tenantId,
      outletId,
      sessionId,
      body.toTableId,
      user.id,
      typeof body?.reason === 'string' ? body.reason : undefined,
    );
  }

  @Post('outlets/:outletId/sessions/:sessionId/merge')
  mergeSession(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('sessionId') sessionId: string,
    @Body() body: { tableIds?: unknown },
  ) {
    if (!Array.isArray(body?.tableIds) || body.tableIds.some((id) => typeof id !== 'string')) {
      throw new ApiException(400, 'INVALID_INPUT', 'tableIds (string[]) is required.');
    }
    return this.sessions.mergeSession(user.tenantId, outletId, sessionId, body.tableIds, user.id);
  }

  @Post('outlets/:outletId/sessions/:sessionId/split')
  splitSession(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('sessionId') sessionId: string,
    @Body() body: { tableId?: unknown },
  ) {
    if (typeof body?.tableId !== 'string') throw new ApiException(400, 'INVALID_INPUT', 'tableId is required.');
    return this.sessions.splitSession(user.tenantId, outletId, sessionId, body.tableId, user.id);
  }
}
