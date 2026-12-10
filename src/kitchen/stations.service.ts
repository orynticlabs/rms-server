import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import { OutletScopeService } from '../floor-plan/outlet-scope.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface StationInput {
  name: string;
  sortOrder?: number;
}

@Injectable()
export class StationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outletScope: OutletScopeService,
  ) {}

  async listStations(tenantId: string, outletId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.kdsStation.findMany({ where: { outletId }, orderBy: { sortOrder: 'asc' } }),
    );
  }

  async createStation(tenantId: string, outletId: string, input: StationInput) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    const name = input.name.trim();
    if (!name) throw new ApiException(400, 'INVALID_NAME', 'Station name is required.');
    try {
      return await this.prisma.withOutlet(tenantId, outletId, (tx) =>
        tx.kdsStation.create({ data: { outletId, name, sortOrder: input.sortOrder ?? 0 } }),
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiException(409, 'DUPLICATE_STATION', 'A station with this name already exists.');
      throw err;
    }
  }

  async updateStation(tenantId: string, outletId: string, stationId: string, input: Partial<StationInput> & { isActive?: boolean }) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    try {
      return await this.prisma.withOutlet(tenantId, outletId, (tx) =>
        tx.kdsStation.update({
          where: { id: stationId },
          data: {
            ...(input.name !== undefined ? { name: input.name.trim() } : {}),
            ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          },
        }),
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiException(409, 'DUPLICATE_STATION', 'A station with this name already exists.');
      throw err;
    }
  }

  async assignProduct(tenantId: string, outletId: string, productId: string, stationId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.productStation.upsert({
        where: { outletId_productId: { outletId, productId } },
        update: { stationId },
        create: { outletId, productId, stationId },
      }),
    );
  }

  async unassignProduct(tenantId: string, outletId: string, productId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    await this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.productStation.delete({ where: { outletId_productId: { outletId, productId } } }),
    );
  }

  async listAssignments(tenantId: string, outletId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) => tx.productStation.findMany({ where: { outletId } }));
  }
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: string }).code === 'P2002';
}
