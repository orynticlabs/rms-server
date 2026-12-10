import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '../../generated/prisma-auth/index.js';
import { AuthPrismaService } from '../prisma/auth-prisma.service.js';
import { RedisService } from '../redis/redis.service.js';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds?: number;
}

const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

/**
 * Port of restaurant-cafe-frontend/orycms/lib/rate-limit.ts. Redis-backed fixed-window limiter,
 * falls back to the `rate_limits` Postgres table (no RLS — keyed by an arbitrary string, not a
 * tenant) if Redis is unreachable; fails open if both are down.
 */
@Injectable()
export class RateLimitService {
  private readonly logger = new Logger(RateLimitService.name);

  constructor(
    private readonly prisma: AuthPrismaService,
    private readonly redis: RedisService,
  ) {}

  async check(key: string, maxAttempts = 7, windowMs = 15 * 60 * 1000): Promise<RateLimitResult> {
    const viaRedis = await this.checkRedis(key, maxAttempts, windowMs);
    if (viaRedis) return viaRedis;
    return this.checkPostgres(key, maxAttempts, windowMs);
  }

  private async checkRedis(
    key: string,
    maxAttempts: number,
    windowMs: number,
  ): Promise<RateLimitResult | null> {
    const client = this.redis.getClient();
    if (!client) return null;

    try {
      const redisKey = `ratelimit:${hashKey(key)}`;
      const count = await client.incr(redisKey);
      if (count === 1) await client.pexpire(redisKey, windowMs);
      const ttlMs = await client.pttl(redisKey);
      const retryAfterSeconds = Math.max(1, Math.ceil((ttlMs > 0 ? ttlMs : windowMs) / 1000));
      return count > maxAttempts
        ? { allowed: false, remaining: 0, retryAfterSeconds }
        : { allowed: true, remaining: maxAttempts - count };
    } catch (err) {
      this.logger.error(`Redis rate limit check failed, falling back to Postgres: ${err}`);
      return null;
    }
  }

  private async checkPostgres(
    key: string,
    maxAttempts: number,
    windowMs: number,
  ): Promise<RateLimitResult> {
    try {
      const rows = await this.prisma.$queryRaw<{ count: number; reset_at: Date }[]>(
        Prisma.sql`
          INSERT INTO rate_limits (key, count, reset_at)
          VALUES (${hashKey(key)}, 1, NOW() + make_interval(secs => ${Math.ceil(windowMs / 1000)}))
          ON CONFLICT (key) DO UPDATE SET
            count = CASE WHEN rate_limits.reset_at <= NOW() THEN 1 ELSE rate_limits.count + 1 END,
            reset_at = CASE WHEN rate_limits.reset_at <= NOW() THEN NOW() + make_interval(secs => ${Math.ceil(windowMs / 1000)}) ELSE rate_limits.reset_at END
          RETURNING count, reset_at
        `,
      );
      const count = Number(rows[0].count);
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((new Date(rows[0].reset_at).getTime() - Date.now()) / 1000),
      );
      if (Math.random() < 0.01) {
        void this.prisma.$executeRaw`DELETE FROM rate_limits WHERE reset_at < NOW() - INTERVAL '1 day'`.catch(
          () => {},
        );
      }
      return count > maxAttempts
        ? { allowed: false, remaining: 0, retryAfterSeconds }
        : { allowed: true, remaining: maxAttempts - count };
    } catch (err) {
      // Both backends are down — don't lock everyone out over an infra hiccup.
      this.logger.error(`Postgres rate limit check failed: ${err}`);
      return { allowed: true, remaining: maxAttempts };
    }
  }
}
