import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { ApiException } from '../common/envelope/api.exception.js';
import type { TableShape } from '../../generated/prisma-business/index.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OutletScopeService } from './outlet-scope.service.js';

export interface TableInput {
  areaId: string;
  label: string;
  name?: string;
  seats?: number;
  minGuests?: number;
  maxGuests?: number;
  shape?: TableShape;
  positionX?: number;
  positionY?: number;
  width?: number;
  height?: number;
  rotation?: number;
  sortOrder?: number;
}

const MAX_QR_PER_TABLE = 12;

/**
 * Display status derivation — the brief's explicit instruction not to conflate reservation/
 * occupancy/payment in one field, applied: occupancy is derived from an open TableSession (the
 * old frontend's proven pattern), billState is its own axis, operationalStatus only covers "no
 * active session" states. This function is the one place all three get folded into the single
 * badge a floor-plan UI actually wants to render.
 */
export type TableDisplayStatus =
  | 'available'
  | 'reserved'
  | 'cleaning'
  | 'out_of_service'
  | 'occupied'
  | 'bill_requested'
  | 'payment_pending';

@Injectable()
export class TablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outletScope: OutletScopeService,
  ) {}

  async listTables(tenantId: string, outletId: string, areaId?: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    const tables = await this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.diningTable.findMany({
        where: { outletId, ...(areaId ? { areaId } : {}) },
        orderBy: { sortOrder: 'asc' },
        include: {
          sessionLinks: {
            where: { session: { closedAt: null } },
            include: { session: true },
          },
          qrCodes: true,
        },
      }),
    );
    return tables.map((table) => {
      const activeLink = table.sessionLinks[0];
      const displayStatus: TableDisplayStatus = activeLink
        ? activeLink.session.billState === 'bill_requested'
          ? 'bill_requested'
          : activeLink.session.billState === 'payment_pending'
            ? 'payment_pending'
            : 'occupied'
        : table.operationalStatus;
      return {
        ...table,
        displayStatus,
        activeSession: activeLink?.session ?? null,
      };
    });
  }

  async createTable(tenantId: string, outletId: string, input: TableInput) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    const label = input.label.trim();
    if (!label) throw new ApiException(400, 'INVALID_LABEL', 'Table label is required.');
    try {
      return await this.prisma.withOutlet(tenantId, outletId, (tx) =>
        tx.diningTable.create({
          data: {
            outletId,
            areaId: input.areaId,
            label,
            name: input.name,
            seats: input.seats ?? 4,
            minGuests: input.minGuests,
            maxGuests: input.maxGuests,
            shape: input.shape ?? 'rectangle',
            positionX: input.positionX ?? 0,
            positionY: input.positionY ?? 0,
            width: input.width ?? 80,
            height: input.height ?? 80,
            rotation: input.rotation ?? 0,
            sortOrder: input.sortOrder ?? 0,
          },
        }),
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiException(409, 'DUPLICATE_LABEL', 'A table with this label already exists.');
      throw err;
    }
  }

  async updateTable(tenantId: string, outletId: string, tableId: string, input: Partial<TableInput> & { operationalStatus?: string; isActive?: boolean }) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    try {
      return await this.prisma.withOutlet(tenantId, outletId, (tx) =>
        tx.diningTable.update({
          where: { id: tableId },
          data: {
            ...(input.areaId !== undefined ? { areaId: input.areaId } : {}),
            ...(input.label !== undefined ? { label: input.label.trim() } : {}),
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.seats !== undefined ? { seats: input.seats } : {}),
            ...(input.minGuests !== undefined ? { minGuests: input.minGuests } : {}),
            ...(input.maxGuests !== undefined ? { maxGuests: input.maxGuests } : {}),
            ...(input.shape !== undefined ? { shape: input.shape } : {}),
            ...(input.positionX !== undefined ? { positionX: input.positionX } : {}),
            ...(input.positionY !== undefined ? { positionY: input.positionY } : {}),
            ...(input.width !== undefined ? { width: input.width } : {}),
            ...(input.height !== undefined ? { height: input.height } : {}),
            ...(input.rotation !== undefined ? { rotation: input.rotation } : {}),
            ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
            ...(input.operationalStatus !== undefined
              ? { operationalStatus: input.operationalStatus as TableOperationalStatusInput }
              : {}),
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
            updatedAt: new Date(),
          },
        }),
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiException(409, 'DUPLICATE_LABEL', 'A table with this label already exists.');
      throw err;
    }
  }

  /** Blocks deletion while an open session exists — fixes the old system's silent-cascade bug
   * (see the audit) rather than reproducing it. */
  async deleteTable(tenantId: string, outletId: string, tableId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    await this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const openLink = await tx.tableSessionTable.findFirst({
        where: { tableId, session: { closedAt: null } },
      });
      if (openLink) {
        throw new ApiException(409, 'TABLE_HAS_OPEN_SESSION', 'Close this table\'s active session before deleting it.');
      }
      await tx.diningTable.delete({ where: { id: tableId } });
    });
  }

  // --- QR codes ------------------------------------------------------------------------------
  // Token design ported from the old frontend's proven table-qr.ts: randomBytes(12) base64url
  // (96 bits entropy), global uniqueness, pause (isActive) distinct from regenerate (new token).

  async listQrCodes(tenantId: string, outletId: string, tableId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) => tx.tableQrCode.findMany({ where: { tableId } }));
  }

  async createQrCode(tenantId: string, outletId: string, tableId: string, label?: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const count = await tx.tableQrCode.count({ where: { tableId } });
      if (count >= MAX_QR_PER_TABLE) throw new ApiException(400, 'QR_LIMIT', 'This table already has the maximum number of QR codes.');
      return tx.tableQrCode.create({
        data: { outletId, tableId, token: generateToken(), label: label?.trim() ?? '' },
      });
    });
  }

  async regenerateQrCode(tenantId: string, outletId: string, qrId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.tableQrCode.update({ where: { id: qrId }, data: { token: generateToken(), scanCount: 0 } }),
    );
  }

  async setQrActive(tenantId: string, outletId: string, qrId: string, isActive: boolean) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) => tx.tableQrCode.update({ where: { id: qrId }, data: { isActive } }));
  }
}

type TableOperationalStatusInput = 'available' | 'reserved' | 'cleaning' | 'out_of_service';

function generateToken(): string {
  return randomBytes(12).toString('base64url');
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: string }).code === 'P2002';
}
