import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface ProductVariantInput {
  label: string;
  price: number;
  sortOrder?: number;
}

export interface ProductInput {
  categoryId?: string | null;
  name: string;
  description?: string;
  images?: string[];
  highlightIngredients?: string[];
  tags?: string[];
  isVeg?: boolean;
  isAvailable?: boolean;
  basePrice?: number;
  prepTimeMinutes?: number | null;
  sortOrder?: number;
  variants?: ProductVariantInput[];
  modifierGroupIds?: string[];
}

const PRODUCT_INCLUDE = {
  variants: { orderBy: { sortOrder: 'asc' as const } },
  modifierGroups: { include: { group: { include: { modifiers: true } } } },
};

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService) {}

  async getProduct(tenantId: string, productId: string) {
    const product = await this.prisma.withTenant(tenantId, (tx) =>
      tx.product.findFirst({ where: { id: productId }, include: PRODUCT_INCLUDE }),
    );
    if (!product) throw new ApiException(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
    return product;
  }

  async createProduct(tenantId: string, input: ProductInput) {
    const name = input.name.trim();
    if (!name) throw new ApiException(400, 'INVALID_NAME', 'Product name is required.');
    return this.prisma.withTenant(tenantId, async (tx) => {
      const product = await tx.product.create({
        data: {
          categoryId: input.categoryId ?? null,
          name,
          description: input.description ?? '',
          images: input.images ?? [],
          highlightIngredients: input.highlightIngredients ?? [],
          tags: input.tags ?? [],
          isVeg: input.isVeg ?? true,
          isAvailable: input.isAvailable ?? true,
          basePrice: input.basePrice ?? 0,
          prepTimeMinutes: input.prepTimeMinutes ?? null,
          sortOrder: input.sortOrder ?? 0,
        },
      });
      if (input.variants?.length) {
        await tx.productVariant.createMany({
          data: input.variants.map((v, i) => ({
            productId: product.id,
            label: v.label.trim(),
            price: v.price,
            sortOrder: v.sortOrder ?? i,
          })),
        });
      }
      for (const groupId of input.modifierGroupIds ?? []) {
        await tx.productModifierGroup.create({ data: { productId: product.id, groupId } });
      }
      return tx.product.findUniqueOrThrow({ where: { id: product.id }, include: PRODUCT_INCLUDE });
    });
  }

  async updateProduct(tenantId: string, productId: string, input: Partial<Omit<ProductInput, 'variants' | 'modifierGroupIds'>>) {
    return this.prisma.withTenant(tenantId, (tx) =>
      tx.product.update({
        where: { id: productId },
        data: {
          ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.images !== undefined ? { images: input.images } : {}),
          ...(input.highlightIngredients !== undefined ? { highlightIngredients: input.highlightIngredients } : {}),
          ...(input.tags !== undefined ? { tags: input.tags } : {}),
          ...(input.isVeg !== undefined ? { isVeg: input.isVeg } : {}),
          ...(input.isAvailable !== undefined ? { isAvailable: input.isAvailable } : {}),
          ...(input.basePrice !== undefined ? { basePrice: input.basePrice } : {}),
          ...(input.prepTimeMinutes !== undefined ? { prepTimeMinutes: input.prepTimeMinutes } : {}),
          ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
          updatedAt: new Date(),
        },
        include: PRODUCT_INCLUDE,
      }),
    );
  }

  async deleteProduct(tenantId: string, productId: string) {
    await this.prisma.withTenant(tenantId, (tx) => tx.product.delete({ where: { id: productId } }));
  }

  async addVariant(tenantId: string, productId: string, input: ProductVariantInput) {
    const label = input.label.trim();
    if (!label) throw new ApiException(400, 'INVALID_LABEL', 'Variant label is required.');
    return this.prisma.withTenant(tenantId, (tx) =>
      tx.productVariant.create({ data: { productId, label, price: input.price, sortOrder: input.sortOrder ?? 0 } }),
    );
  }

  async updateVariant(tenantId: string, variantId: string, input: Partial<ProductVariantInput>) {
    return this.prisma.withTenant(tenantId, (tx) =>
      tx.productVariant.update({
        where: { id: variantId },
        data: {
          ...(input.label !== undefined ? { label: input.label.trim() } : {}),
          ...(input.price !== undefined ? { price: input.price } : {}),
          ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
        },
      }),
    );
  }

  async deleteVariant(tenantId: string, variantId: string) {
    await this.prisma.withTenant(tenantId, (tx) => tx.productVariant.delete({ where: { id: variantId } }));
  }

  async attachModifierGroup(tenantId: string, productId: string, groupId: string) {
    try {
      return await this.prisma.withTenant(tenantId, (tx) => tx.productModifierGroup.create({ data: { productId, groupId } }));
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiException(409, 'ALREADY_ATTACHED', 'This modifier group is already attached to this product.');
      throw err;
    }
  }

  async detachModifierGroup(tenantId: string, productId: string, groupId: string) {
    await this.prisma.withTenant(tenantId, (tx) =>
      tx.productModifierGroup.delete({ where: { productId_groupId: { productId, groupId } } }),
    );
  }
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: string }).code === 'P2002';
}
