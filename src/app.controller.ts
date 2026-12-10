import { Controller, Get } from '@nestjs/common';
import { AuthPrismaService } from './prisma/auth-prisma.service.js';
import { RedisService } from './redis/redis.service.js';

@Controller('health')
export class AppController {
  constructor(
    private readonly auth: AuthPrismaService,
    private readonly redis: RedisService,
  ) {}

  @Get()
  async health() {
    const [postgres, redis] = await Promise.all([this.checkPostgres(), this.checkRedis()]);
    return { status: postgres && redis ? 'ok' : 'degraded', checks: { postgres, redis } };
  }

  /** There's no single shared business database to ping anymore (database-per-tenant, see
   *  PrismaService) — the auth database is always reachable as exactly one connection, and its
   *  health is a meaningful proxy for "the database layer is up." */
  private async checkPostgres(): Promise<boolean> {
    try {
      await this.auth.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }

  private async checkRedis(): Promise<boolean> {
    const client = this.redis.getClient();
    if (!client) return false;
    try {
      await client.ping();
      return true;
    } catch {
      return false;
    }
  }
}
