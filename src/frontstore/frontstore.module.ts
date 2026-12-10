import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { ApiCredentialGuard } from '../auth/api-credential.guard.js';
import { FrontstoreController } from './frontstore.controller.js';

@Module({
  imports: [CatalogModule, OrdersModule],
  controllers: [FrontstoreController],
  providers: [ApiCredentialGuard],
})
export class FrontstoreModule {}
