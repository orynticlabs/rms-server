import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FloorPlanModule } from '../floor-plan/floor-plan.module.js';
import { CatalogController } from './catalog.controller.js';
import { CatalogImagesService } from './catalog-images.service.js';
import { CategoriesService } from './categories.service.js';
import { ModifierGroupsService } from './modifier-groups.service.js';
import { ProductsService } from './products.service.js';

@Module({
  imports: [AuthModule, FloorPlanModule],
  controllers: [CatalogController],
  providers: [CategoriesService, ProductsService, ModifierGroupsService, CatalogImagesService],
  exports: [CategoriesService, ProductsService],
})
export class CatalogModule {}
