import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface ModifierGroupInput {
  name: string;
  isMultiSelect?: boolean;
  minSelect?: number;
  maxSelect?: number | null;
  sortOrder?: number;
}

export interface ModifierInput {
  name: string;
  priceDelta?: number;
  sortOrder?: number;
}

@Injectable()
export class ModifierGroupsService {
  constructor(private readonly prisma: PrismaService) {}

  listGroups(tenantId: string) {
    return this.prisma.withTenant(tenantId, (tx) =>
      tx.modifierGroup.findMany({
        orderBy: { sortOrder: 'asc' },
        include: { modifiers: { orderBy: { sortOrder: 'asc' } } },
      }),
    );
  }

  async createGroup(tenantId: string, input: ModifierGroupInput) {
    const name = input.name.trim();
    if (!name) throw new ApiException(400, 'INVALID_NAME', 'Modifier group name is required.');
    try {
      return await this.prisma.withTenant(tenantId, (tx) =>
        tx.modifierGroup.create({
          data: {
            name,
            isMultiSelect: input.isMultiSelect ?? true,
            minSelect: input.minSelect ?? 0,
            maxSelect: input.maxSelect ?? null,
            sortOrder: input.sortOrder ?? 0,
          },
        }),
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiException(409, 'DUPLICATE_GROUP', 'A modifier group with this name already exists.');
      throw err;
    }
  }

  async updateGroup(tenantId: string, groupId: string, input: Partial<ModifierGroupInput>) {
    try {
      return await this.prisma.withTenant(tenantId, (tx) =>
        tx.modifierGroup.update({
          where: { id: groupId },
          data: {
            ...(input.name !== undefined ? { name: input.name.trim() } : {}),
            ...(input.isMultiSelect !== undefined ? { isMultiSelect: input.isMultiSelect } : {}),
            ...(input.minSelect !== undefined ? { minSelect: input.minSelect } : {}),
            ...(input.maxSelect !== undefined ? { maxSelect: input.maxSelect } : {}),
            ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
          },
        }),
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiException(409, 'DUPLICATE_GROUP', 'A modifier group with this name already exists.');
      throw err;
    }
  }

  async addModifier(tenantId: string, groupId: string, input: ModifierInput) {
    const name = input.name.trim();
    if (!name) throw new ApiException(400, 'INVALID_NAME', 'Modifier name is required.');
    return this.prisma.withTenant(tenantId, (tx) =>
      tx.modifier.create({ data: { groupId, name, priceDelta: input.priceDelta ?? 0, sortOrder: input.sortOrder ?? 0 } }),
    );
  }

  async updateModifier(tenantId: string, modifierId: string, input: Partial<ModifierInput>) {
    return this.prisma.withTenant(tenantId, (tx) =>
      tx.modifier.update({
        where: { id: modifierId },
        data: {
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.priceDelta !== undefined ? { priceDelta: input.priceDelta } : {}),
          ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
        },
      }),
    );
  }

  async deleteModifier(tenantId: string, modifierId: string) {
    await this.prisma.withTenant(tenantId, (tx) => tx.modifier.delete({ where: { id: modifierId } }));
  }
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: string }).code === 'P2002';
}
