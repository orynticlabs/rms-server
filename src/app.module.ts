import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AuthModule } from './auth/auth.module.js';
import { BillingModule } from './billing/billing.module.js';
import { CacheModule } from './cache/cache.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { FloorPlanModule } from './floor-plan/floor-plan.module.js';
import { FrontstoreModule } from './frontstore/frontstore.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { KitchenModule } from './kitchen/kitchen.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { OutletsModule } from './outlets/outlets.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ProvisioningModule } from './provisioning/provisioning.module.js';
import { RateLimitModule } from './rate-limit/rate-limit.module.js';
import { RedisModule } from './redis/redis.module.js';
import { ReservationsModule } from './reservations/reservations.module.js';
import { StaffModule } from './staff/staff.module.js';
import { OverviewModule } from './overview/overview.module.js';
import { AccountModule } from './account/account.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { AiModule } from './ai/ai.module.js';
import { StorefrontModule } from './storefront/storefront.module.js';

@Module({
  imports: [
    PrismaModule,
    RedisModule,
    CacheModule,
    RateLimitModule,
    AuthModule,
    ProvisioningModule,
    FloorPlanModule,
    OutletsModule,
    CatalogModule,
    KitchenModule,
    OrdersModule,
    BillingModule,
    PaymentsModule,
    FrontstoreModule,
    ReservationsModule,
    InventoryModule,
    StaffModule,
    OverviewModule,
    AccountModule,
    SettingsModule,
    AiModule,
    StorefrontModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
