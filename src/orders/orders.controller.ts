import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CombinedAuthGuard } from '../auth/combined-auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { SessionUser } from '../auth/session.service.js';
import { ApiException } from '../common/envelope/api.exception.js';
import type { OrderStatus } from '../../generated/prisma-business/index.js';
import { OrdersService } from './orders.service.js';

@Controller()
@UseGuards(CombinedAuthGuard)
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get('outlets/:outletId/orders')
  listOrders(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Query('status') status?: OrderStatus,
    @Query('tableSessionId') tableSessionId?: string,
  ) {
    return this.orders.listOrders(user.tenantId, outletId, status, tableSessionId);
  }

  @Get('outlets/:outletId/customers')
  listCustomers(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string) {
    return this.orders.listCustomers(user.tenantId, outletId);
  }

  @Get('outlets/:outletId/orders/:id')
  getOrder(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Param('id') id: string) {
    return this.orders.getOrder(user.tenantId, outletId, id);
  }

  @Post('outlets/:outletId/orders')
  createOrder(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Body() body: Record<string, unknown>) {
    if (!Array.isArray(body?.items) || body.items.length === 0) {
      throw new ApiException(400, 'NO_ITEMS', 'At least one item is required.');
    }
    return this.orders.createOrder(user.tenantId, outletId, user.id, body as never);
  }

  @Patch('outlets/:outletId/orders/:id/status')
  updateStatus(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('id') id: string,
    @Body() body: { status?: unknown; note?: unknown },
  ) {
    if (typeof body?.status !== 'string') throw new ApiException(400, 'INVALID_INPUT', 'status is required.');
    return this.orders.updateStatus(
      user.tenantId,
      outletId,
      id,
      user.id,
      body.status as OrderStatus,
      typeof body?.note === 'string' ? body.note : undefined,
    );
  }

  @Post('outlets/:outletId/order-items/:itemId/void')
  voidItem(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('itemId') itemId: string,
    @Body() body: { reason?: unknown },
  ) {
    if (typeof body?.reason !== 'string') throw new ApiException(400, 'REASON_REQUIRED', 'A void reason is required.');
    return this.orders.voidItem(user.tenantId, outletId, itemId, user.id, body.reason);
  }
}
