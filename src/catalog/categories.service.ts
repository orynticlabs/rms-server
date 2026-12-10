import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface CategoryInput {
  name: string;
  sortOrder?: number;
}

@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  listCategories(tenantId: string) {
    return this.prisma.withTenant(tenantId, (tx) =>
      tx.category.findMany({ orderBy: { sortOrder: 'asc' } }),
    );
  }

  async createCategory(tenantId: string, input: CategoryInput) {
    const name = input.name.trim();
    if (!name) throw new ApiException(400, 'INVALID_NAME', 'Category name is required.');
    try {
      return await this.prisma.withTenant(tenantId, (tx) =>
        tx.category.create({ data: { name, sortOrder: input.sortOrder ?? 0 } }),
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiException(409, 'DUPLICATE_CATEGORY', 'A category with this name already exists.');
      throw err;
    }
  }

  async updateCategory(tenantId: string, categoryId: string, input: Partial<CategoryInput> & { isActive?: boolean }) {
    try {
      return await this.prisma.withTenant(tenantId, (tx) =>
        tx.category.update({
          where: { id: categoryId },
          data: {
            ...(input.name !== undefined ? { name: input.name.trim() } : {}),
            ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          },
        }),
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiException(409, 'DUPLICATE_CATEGORY', 'A category with this name already exists.');
      throw err;
    }
  }

  async listProducts(tenantId: string, categoryId: string) {
    return this.prisma.withTenant(tenantId, (tx) =>
      tx.product.findMany({
        where: { categoryId },
        orderBy: { sortOrder: 'asc' },
        include: { variants: { orderBy: { sortOrder: 'asc' } }, modifierGroups: { include: { group: { include: { modifiers: true } } } } },
      }),
    );
  }
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: string }).code === 'P2002';
}
