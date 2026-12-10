import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';
import { AuthPrismaService } from './auth-prisma.service.js';

@Global()
@Module({
  providers: [PrismaService, AuthPrismaService],
  exports: [PrismaService, AuthPrismaService],
})
export class PrismaModule {}
