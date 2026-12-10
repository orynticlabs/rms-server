import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CombinedAuthGuard } from '../auth/combined-auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { SessionUser } from '../auth/session.service.js';
import { ApiException } from '../common/envelope/api.exception.js';
import type { KitchenTicketStatus } from '../../generated/prisma-business/index.js';
import { PermissionsService } from '../floor-plan/permissions.service.js';
import { StationsService } from './stations.service.js';
import { TicketsService } from './tickets.service.js';

const MANAGE = 'kitchen:manage';

@Controller()
@UseGuards(CombinedAuthGuard)
export class KitchenController {
  constructor(
    private readonly stations: StationsService,
    private readonly tickets: TicketsService,
    private readonly permissions: PermissionsService,
  ) {}

  @Get('outlets/:outletId/stations')
  listStations(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string) {
    return this.stations.listStations(user.tenantId, outletId);
  }

  @Post('outlets/:outletId/stations')
  async createStation(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Body() body: { name?: unknown; sortOrder?: unknown }) {
    await this.permissions.assertOutletPermission(user.id, user.tenantId, outletId, MANAGE);
    return this.stations.createStation(user.tenantId, outletId, {
      name: typeof body?.name === 'string' ? body.name : '',
      sortOrder: typeof body?.sortOrder === 'number' ? body.sortOrder : undefined,
    });
  }

  @Patch('outlets/:outletId/stations/:id')
  async updateStation(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('id') id: string,
    @Body() body: { name?: unknown; sortOrder?: unknown; isActive?: unknown },
  ) {
    await this.permissions.assertOutletPermission(user.id, user.tenantId, outletId, MANAGE);
    return this.stations.updateStation(user.tenantId, outletId, id, {
      ...(typeof body?.name === 'string' ? { name: body.name } : {}),
      ...(typeof body?.sortOrder === 'number' ? { sortOrder: body.sortOrder } : {}),
      ...(typeof body?.isActive === 'boolean' ? { isActive: body.isActive } : {}),
    });
  }

  @Get('outlets/:outletId/product-stations')
  listAssignments(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string) {
    return this.stations.listAssignments(user.tenantId, outletId);
  }

  @Post('outlets/:outletId/product-stations')
  async assignProduct(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Body() body: { productId?: unknown; stationId?: unknown },
  ) {
    await this.permissions.assertOutletPermission(user.id, user.tenantId, outletId, MANAGE);
    if (typeof body?.productId !== 'string' || typeof body?.stationId !== 'string') {
      throw new ApiException(400, 'INVALID_INPUT', 'productId and stationId are required.');
    }
    return this.stations.assignProduct(user.tenantId, outletId, body.productId, body.stationId);
  }

  @Delete('outlets/:outletId/product-stations/:productId')
  async unassignProduct(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Param('productId') productId: string) {
    await this.permissions.assertOutletPermission(user.id, user.tenantId, outletId, MANAGE);
    await this.stations.unassignProduct(user.tenantId, outletId, productId);
    return undefined;
  }

  @Get('outlets/:outletId/kitchen-tickets')
  listTickets(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Query('status') status?: KitchenTicketStatus,
    @Query('stationId') stationId?: string,
  ) {
    return this.tickets.listTickets(user.tenantId, outletId, status, stationId);
  }

  @Patch('outlets/:outletId/kitchen-tickets/:id/status')
  updateTicketStatus(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('id') id: string,
    @Body() body: { status?: unknown },
  ) {
    if (typeof body?.status !== 'string') throw new ApiException(400, 'INVALID_INPUT', 'status is required.');
    return this.tickets.updateTicketStatus(user.tenantId, outletId, id, body.status as KitchenTicketStatus);
  }
}
