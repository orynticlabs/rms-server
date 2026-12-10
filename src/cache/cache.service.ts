import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../redis/redis.service.js';

/**
 * Port of restaurant-cafe-frontend/orycms/lib/cache.ts. Short-TTL read cache for public,
 * read-heavy data (storefront menu). Fails open: a miss/error always falls back to "go read
 * Postgres", never to stale/wrong data.
 */
@Injectable()
export class CacheService {
  private readonly logger = new Logger(CacheService.name);

  constructor(private readonly redis: RedisService) {}

  async get<T>(key: string): Promise<T | null> {
    const client = this.redis.getClient();
    if (!client) return null;
    try {
      const raw = await client.get(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch (err) {
      this.logger.error(`Cache get failed for "${key}": ${err}`);
      return null;
    }
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    const client = this.redis.getClient();
    if (!client) return;
    try {
      await client.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    } catch (err) {
      this.logger.error(`Cache set failed for "${key}": ${err}`);
    }
  }

  /** Call on every write that could change what a cached key holds. */
  async del(...keys: string[]): Promise<void> {
    const client = this.redis.getClient();
    if (!client || keys.length === 0) return;
    try {
      await client.del(...keys);
    } catch (err) {
      this.logger.error(`Cache invalidation failed for [${keys.join(', ')}]: ${err}`);
    }
  }
}

export const publicMenuCacheKey = (tenantId: string) => `menu:public:${tenantId}`;
/** Theme + business details for the public menu. */
export const menuBrandCacheKey = (tenantId: string) => `menu:brand:${tenantId}`;
