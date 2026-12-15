import { Module } from '@nestjs/common';
import { OutletsModule } from '../outlets/outlets.module.js';
import { ProvisioningController } from './provisioning.controller.js';
import { ProvisioningService } from './provisioning.service.js';
import { WebhookSecretGuard } from './webhook-secret.guard.js';

@Module({
  imports: [OutletsModule],
  controllers: [ProvisioningController],
  providers: [ProvisioningService, WebhookSecretGuard],
})
export class ProvisioningModule {}
