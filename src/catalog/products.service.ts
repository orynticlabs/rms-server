import { Injectable } from '@nestjs/common';
import { FoodType, ProductChannel, SpiceLevel } from '../../generated/prisma-business/index.js';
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
  dietaryTags?: string[];
  isVeg?: boolean;
  foodType?: FoodType;
  isAvailable?: boolean;
  basePrice?: number;
  sku?: string | null;
  itemType?: string | null;
  costPrice?: number | null;
  discountPrice?: number | null;
  taxRuleId?: string | null;
  kitchenNotes?: string | null;
  calories?: number | null;
  allergens?: string[];
  spiceLevel?: SpiceLevel | null;
  channels?: ProductChannel[];
  prepTimeMinutes?: number | null;
  sortOrder?: number;
  variants?: ProductVariantInput[];
  modifierGroupIds?: string[];
}

const FOOD_TYPES = Object.values(FoodType);
const SPICE_LEVELS = Object.values(SpiceLevel);
const PRODUCT_CHANNELS = Object.values(ProductChannel);

const PRODUCT_INCLUDE = {
  category: true,
  variants: { orderBy: { sortOrder: 'asc' as const } },
  modifierGroups: { include: { group: { include: { modifiers: true } } } },
  channelPrices: true,
};

function validateEnumFields(input: Pick<ProductInput, 'foodType' | 'spiceLevel' | 'channels'>) {
  if (input.foodType !== undefined && !FOOD_TYPES.includes(input.foodType)) {
    throw new ApiException(400, 'INVALID_INPUT', `foodType must be one of: ${FOOD_TYPES.join(', ')}.`);
  }
  if (input.spiceLevel != null && !SPICE_LEVELS.includes(input.spiceLevel)) {
    throw new ApiException(400, 'INVALID_INPUT', `spiceLevel must be one of: ${SPICE_LEVELS.join(', ')}.`);
  }
  if (input.channels !== undefined) {
    for (const channel of input.channels) {
      if (!PRODUCT_CHANNELS.includes(channel)) {
        throw new ApiException(400, 'INVALID_INPUT', `channels must only contain: ${PRODUCT_CHANNELS.join(', ')}.`);
      }
    }
  }
}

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

  /** Every product for this tenant, regardless of category — including ones whose category was
   * deleted (`categoryId` goes null on delete, `onDelete: SetNull`). The Catalog list page used to
   * build its product list by iterating known categories and fetching each one's products, which
   * silently hid any product with a null/orphaned categoryId since no "uncategorized" bucket was
   * ever fetched. This is the single source of truth for "every item that exists" instead. */
  async listAllProducts(tenantId: string) {
    return this.prisma.withTenant(tenantId, (tx) =>
      tx.product.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }], include: PRODUCT_INCLUDE }),
    );
  }

  async createProduct(tenantId: string, input: ProductInput) {
    const name = input.name.trim();
    if (!name) throw new ApiException(400, 'INVALID_NAME', 'Product name is required.');
    validateEnumFields(input);
    return this.prisma.withTenant(tenantId, async (tx) => {
      const product = await tx.product.create({
        data: {
          categoryId: input.categoryId ?? null,
          name,
          description: input.description ?? '',
          images: input.images ?? [],
          highlightIngredients: input.highlightIngredients ?? [],
          tags: input.tags ?? [],
          dietaryTags: input.dietaryTags ?? [],
          isVeg: input.isVeg ?? true,
          foodType: input.foodType ?? FoodType.veg,
          isAvailable: input.isAvailable ?? true,
          basePrice: input.basePrice ?? 0,
          sku: input.sku ?? null,
          itemType: input.itemType ?? null,
          costPrice: input.costPrice ?? null,
          discountPrice: input.discountPrice ?? null,
          taxRuleId: input.taxRuleId ?? null,
          kitchenNotes: input.kitchenNotes ?? null,
          calories: input.calories ?? null,
          allergens: input.allergens ?? [],
          spiceLevel: input.spiceLevel ?? null,
          channels: input.channels ?? [...PRODUCT_CHANNELS],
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
    validateEnumFields(input);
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
          ...(input.dietaryTags !== undefined ? { dietaryTags: input.dietaryTags } : {}),
          ...(input.isVeg !== undefined ? { isVeg: input.isVeg } : {}),
          ...(input.foodType !== undefined ? { foodType: input.foodType } : {}),
          ...(input.isAvailable !== undefined ? { isAvailable: input.isAvailable } : {}),
          ...(input.basePrice !== undefined ? { basePrice: input.basePrice } : {}),
          ...(input.sku !== undefined ? { sku: input.sku } : {}),
          ...(input.itemType !== undefined ? { itemType: input.itemType } : {}),
          ...(input.costPrice !== undefined ? { costPrice: input.costPrice } : {}),
          ...(input.discountPrice !== undefined ? { discountPrice: input.discountPrice } : {}),
          ...(input.taxRuleId !== undefined ? { taxRuleId: input.taxRuleId } : {}),
          ...(input.kitchenNotes !== undefined ? { kitchenNotes: input.kitchenNotes } : {}),
          ...(input.calories !== undefined ? { calories: input.calories } : {}),
          ...(input.allergens !== undefined ? { allergens: input.allergens } : {}),
          ...(input.spiceLevel !== undefined ? { spiceLevel: input.spiceLevel } : {}),
          ...(input.channels !== undefined ? { channels: input.channels } : {}),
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

  async setChannelPrice(tenantId: string, productId: string, channel: ProductChannel, price: number) {
    if (!PRODUCT_CHANNELS.includes(channel)) {
      throw new ApiException(400, 'INVALID_INPUT', `channel must be one of: ${PRODUCT_CHANNELS.join(', ')}.`);
    }
    return this.prisma.withTenant(tenantId, (tx) =>
      tx.productChannelPrice.upsert({
        where: { productId_channel: { productId, channel } },
        create: { productId, channel, price },
        update: { price },
      }),
    );
  }

  async removeChannelPrice(tenantId: string, productId: string, channel: ProductChannel) {
    await this.prisma.withTenant(tenantId, (tx) =>
      tx.productChannelPrice.deleteMany({ where: { productId, channel } }),
    );
  }
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: string }).code === 'P2002';
}
