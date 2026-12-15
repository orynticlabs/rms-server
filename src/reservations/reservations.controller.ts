import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CombinedAuthGuard } from '../auth/combined-auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { SessionUser } from '../auth/session.service.js';
import { ApiException } from '../common/envelope/api.exception.js';
import { ReservationsService } from './reservations.service.js';

@Controller()
@UseGuards(CombinedAuthGuard)
export class ReservationsController {
  constructor(private readonly reservations: ReservationsService) {}

  @Get('outlets/:outletId/reservations')
  listReservations(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.reservations.listReservations(user.tenantId, outletId, from, to);
  }

  @Post('outlets/:outletId/reservations')
  createReservation(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Body() body: Record<string, unknown>) {
    if (typeof body?.customerName !== 'string' || typeof body?.customerPhone !== 'string' || typeof body?.reservedFor !== 'string') {
      throw new ApiException(400, 'INVALID_INPUT', 'customerName, customerPhone, and reservedFor are required.');
    }
    if (typeof body?.partySize !== 'number') {
      throw new ApiException(400, 'INVALID_INPUT', 'partySize (number) is required.');
    }
    return this.reservations.createReservation(user.tenantId, outletId, body as unknown as Parameters<ReservationsService['createReservation']>[2]);
  }

  @Patch('outlets/:outletId/reservations/:reservationId')
  updateReservation(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('reservationId') reservationId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.reservations.updateReservation(
      user.tenantId,
      outletId,
      reservationId,
      body as unknown as Parameters<ReservationsService['updateReservation']>[3],
    );
  }

  @Delete('outlets/:outletId/reservations/:reservationId')
  async deleteReservation(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Param('reservationId') reservationId: string) {
    await this.reservations.deleteReservation(user.tenantId, outletId, reservationId);
    return undefined;
  }
}
