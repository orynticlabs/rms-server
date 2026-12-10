import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CombinedAuthGuard } from '../auth/combined-auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { SessionUser } from '../auth/session.service.js';
import { ApiException } from '../common/envelope/api.exception.js';
import { PermissionsService } from './permissions.service.js';
import { TablesService } from './tables.service.js';

@Controller()
@UseGuards(CombinedAuthGuard)
export class TablesController {
  constructor(
    private readonly tables: TablesService,
    private readonly permissions: PermissionsService,
  ) {}

  @Get('outlets/:outletId/tables')
  listTables(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Query('areaId') areaId?: string) {
    return this.tables.listTables(user.tenantId, outletId, areaId);
  }

  @Post('outlets/:outletId/tables')
  createTable(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Body() body: Record<string, unknown>) {
    if (typeof body?.areaId !== 'string' || typeof body?.label !== 'string') {
      throw new ApiException(400, 'INVALID_INPUT', 'areaId and label are required.');
    }
    return this.tables.createTable(user.tenantId, outletId, body as unknown as Parameters<TablesService['createTable']>[2]);
  }

  @Patch('outlets/:outletId/tables/:tableId')
  updateTable(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('tableId') tableId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.tables.updateTable(user.tenantId, outletId, tableId, body as unknown as Parameters<TablesService['updateTable']>[3]);
  }

  @Delete('outlets/:outletId/tables/:tableId')
  async deleteTable(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Param('tableId') tableId: string) {
    await this.permissions.assertOutletPermission(user.id, user.tenantId, outletId, 'tables:delete');
    await this.tables.deleteTable(user.tenantId, outletId, tableId);
    return undefined;
  }

  @Get('outlets/:outletId/tables/:tableId/qr')
  listQrCodes(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Param('tableId') tableId: string) {
    return this.tables.listQrCodes(user.tenantId, outletId, tableId);
  }

  @Post('outlets/:outletId/tables/:tableId/qr')
  createQrCode(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('tableId') tableId: string,
    @Body() body: { label?: unknown },
  ) {
    return this.tables.createQrCode(user.tenantId, outletId, tableId, typeof body?.label === 'string' ? body.label : undefined);
  }

  @Post('outlets/:outletId/qr/:qrId/regenerate')
  regenerateQrCode(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Param('qrId') qrId: string) {
    return this.tables.regenerateQrCode(user.tenantId, outletId, qrId);
  }

  @Patch('outlets/:outletId/qr/:qrId')
  setQrActive(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('qrId') qrId: string,
    @Body() body: { isActive?: unknown },
  ) {
    if (typeof body?.isActive !== 'boolean') throw new ApiException(400, 'INVALID_INPUT', 'isActive (boolean) is required.');
    return this.tables.setQrActive(user.tenantId, outletId, qrId, body.isActive);
  }
}
