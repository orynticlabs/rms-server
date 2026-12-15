import { Injectable } from '@nestjs/common';
import type { ReservationSource, ReservationStatus } from '../../generated/prisma-business/index.js';
import { ApiException } from '../common/envelope/api.exception.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OutletScopeService } from '../floor-plan/outlet-scope.service.js';

export interface ReservationInput {
  customerName: string;
  customerPhone: string;
  partySize: number;
  reservedFor: string;
  notes?: string;
  source?: ReservationSource;
  tableId?: string | null;
}

export interface ReservationUpdateInput {
  customerName?: string;
  customerPhone?: string;
  partySize?: number;
  reservedFor?: string;
  notes?: string;
  status?: ReservationStatus;
  tableId?: string | null;
}

/** Status transitions a staff action can make — same vocabulary as the old schema's reservations
 * table, no state machine enforced here (the old frontend didn't gate transitions either; any
 * status can move to any other, staff correct mistakes by just picking the right one again). */
const VALID_STATUSES: ReservationStatus[] = ['new', 'confirmed', 'seated', 'declined', 'cancelled', 'no_show'];

@Injectable()
export class ReservationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outletScope: OutletScopeService,
  ) {}

  async listReservations(tenantId: string, outletId: string, from?: string, to?: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.reservation.findMany({
        where: {
          outletId,
          ...(from || to
            ? {
                reservedFor: {
                  ...(from ? { gte: new Date(from) } : {}),
                  ...(to ? { lte: new Date(to) } : {}),
                },
              }
            : {}),
        },
        orderBy: { reservedFor: 'asc' },
        include: { table: { select: { id: true, label: true } } },
      }),
    );
  }

  async createReservation(tenantId: string, outletId: string, input: ReservationInput) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    const customerName = input.customerName.trim();
    const customerPhone = input.customerPhone.trim();
    if (!customerName) throw new ApiException(400, 'INVALID_INPUT', 'customerName is required.');
    if (!customerPhone) throw new ApiException(400, 'INVALID_INPUT', 'customerPhone is required.');
    if (!Number.isInteger(input.partySize) || input.partySize < 1 || input.partySize > 100) {
      throw new ApiException(400, 'INVALID_INPUT', 'partySize must be an integer between 1 and 100.');
    }
    const reservedFor = new Date(input.reservedFor);
    if (Number.isNaN(reservedFor.getTime())) throw new ApiException(400, 'INVALID_INPUT', 'reservedFor must be a valid date/time.');

    return this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.reservation.create({
        data: {
          outletId,
          customerName,
          customerPhone,
          partySize: input.partySize,
          reservedFor,
          notes: input.notes?.trim() ?? '',
          source: input.source ?? 'staff',
          tableId: input.tableId ?? null,
        },
        include: { table: { select: { id: true, label: true } } },
      }),
    );
  }

  async updateReservation(tenantId: string, outletId: string, reservationId: string, input: ReservationUpdateInput) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    if (input.status !== undefined && !VALID_STATUSES.includes(input.status)) {
      throw new ApiException(400, 'INVALID_INPUT', `status must be one of: ${VALID_STATUSES.join(', ')}.`);
    }
    if (input.partySize !== undefined && (!Number.isInteger(input.partySize) || input.partySize < 1 || input.partySize > 100)) {
      throw new ApiException(400, 'INVALID_INPUT', 'partySize must be an integer between 1 and 100.');
    }
    let reservedFor: Date | undefined;
    if (input.reservedFor !== undefined) {
      reservedFor = new Date(input.reservedFor);
      if (Number.isNaN(reservedFor.getTime())) throw new ApiException(400, 'INVALID_INPUT', 'reservedFor must be a valid date/time.');
    }

    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const existing = await tx.reservation.findFirst({ where: { id: reservationId, outletId } });
      if (!existing) throw new ApiException(404, 'RESERVATION_NOT_FOUND', 'Reservation not found.');

      return tx.reservation.update({
        where: { id: reservationId },
        data: {
          ...(input.customerName !== undefined ? { customerName: input.customerName.trim() } : {}),
          ...(input.customerPhone !== undefined ? { customerPhone: input.customerPhone.trim() } : {}),
          ...(input.partySize !== undefined ? { partySize: input.partySize } : {}),
          ...(reservedFor !== undefined ? { reservedFor } : {}),
          ...(input.notes !== undefined ? { notes: input.notes.trim() } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.tableId !== undefined ? { tableId: input.tableId } : {}),
        },
        include: { table: { select: { id: true, label: true } } },
      });
    });
  }

  async deleteReservation(tenantId: string, outletId: string, reservationId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    await this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const existing = await tx.reservation.findFirst({ where: { id: reservationId, outletId } });
      if (!existing) throw new ApiException(404, 'RESERVATION_NOT_FOUND', 'Reservation not found.');
      await tx.reservation.delete({ where: { id: reservationId } });
    });
  }
}
