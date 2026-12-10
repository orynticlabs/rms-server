import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OutletScopeService } from './outlet-scope.service.js';

export interface FloorInput {
  name: string;
  sortOrder?: number;
}

export interface DiningAreaInput {
  name: string;
  sortOrder?: number;
}

@Injectable()
export class FloorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outletScope: OutletScopeService,
  ) {}

  async listFloors(tenantId: string, outletId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.floor.findMany({
        where: { outletId },
        orderBy: { sortOrder: 'asc' },
        include: { areas: { orderBy: { sortOrder: 'asc' } } },
      }),
    );
  }

  async createFloor(tenantId: string, outletId: string, input: FloorInput) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    const name = input.name.trim();
    if (!name) throw new ApiException(400, 'INVALID_NAME', 'Floor name is required.');
    try {
      return await this.prisma.withOutlet(tenantId, outletId, (tx) =>
        tx.floor.create({ data: { outletId, name, sortOrder: input.sortOrder ?? 0 } }),
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiException(409, 'DUPLICATE_FLOOR', 'A floor with this name already exists.');
      throw err;
    }
  }

  async updateFloor(tenantId: string, outletId: string, floorId: string, input: Partial<FloorInput> & { isActive?: boolean }) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    try {
      return await this.prisma.withOutlet(tenantId, outletId, (tx) =>
        tx.floor.update({
          where: { id: floorId },
          data: {
            ...(input.name !== undefined ? { name: input.name.trim() } : {}),
            ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          },
        }),
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiException(409, 'DUPLICATE_FLOOR', 'A floor with this name already exists.');
      throw err;
    }
  }

  async listAreas(tenantId: string, outletId: string, floorId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.diningArea.findMany({ where: { floorId }, orderBy: { sortOrder: 'asc' } }),
    );
  }

  async createArea(tenantId: string, outletId: string, floorId: string, input: DiningAreaInput) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    const name = input.name.trim();
    if (!name) throw new ApiException(400, 'INVALID_NAME', 'Area name is required.');
    try {
      return await this.prisma.withOutlet(tenantId, outletId, (tx) =>
        tx.diningArea.create({ data: { outletId, floorId, name, sortOrder: input.sortOrder ?? 0 } }),
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiException(409, 'DUPLICATE_AREA', 'An area with this name already exists on this floor.');
      throw err;
    }
  }
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: string }).code === 'P2002';
}
