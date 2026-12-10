import { Injectable, Logger } from '@nestjs/common';
import { Redis } from 'ioredis';

/**
 * Port of restaurant-cafe-frontend/orycms/lib/redis.ts. Every caller must treat Redis as
 * optional and fail open (go to Postgres / skip the cache) if it's unreachable.
 */
@Injectable()
export class RedisService {
  private readonly logger = new Logger(RedisService.name);
  private client: Redis | null = null;
  private triedConnect = false;

  getClient(): Redis | null {
    const url = process.env.REDIS_URL;
    if (!url) return null;

    if (!this.client && !this.triedConnect) {
      this.triedConnect = true;
      this.client = new Redis(url, {
        maxRetriesPerRequest: 1,
        retryStrategy: () => null,
        lazyConnect: false,
      });
      this.client.on('error', (err: Error) => this.logger.error(`Redis error: ${err.message}`));
    }
    return this.client;
  }
}
