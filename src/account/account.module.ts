import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { AccountController, PasswordResetController } from './account.controller.js';
import { AccountService } from './account.service.js';

@Module({
  imports: [AuthModule, RateLimitModule],
  controllers: [AccountController, PasswordResetController],
  providers: [AccountService],
})
export class AccountModule {}
