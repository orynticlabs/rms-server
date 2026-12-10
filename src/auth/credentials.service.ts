import { Injectable } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { timingSafeEqual } from 'node:crypto';
import { ApiException } from '../common/envelope/api.exception.js';
import { RateLimitService } from '../rate-limit/rate-limit.service.js';
import { type LocalUser, UsersService } from './users.service.js';

const EMAIL_RE = /^\S+@\S+\.\S+$/;
const INVALID_LOGIN = 'Incorrect email or password.';
// Pre-computed dummy hash so an unknown email takes the same time as a real bcrypt compare.
const DUMMY_HASH = '$2b$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ012';

/**
 * Shared by both auth strategies (cookie login in AuthController, JWT login in TokenController)
 * so the rate-limit/timing-safe-compare/legacy-password-upgrade logic — port of
 * app/api/auth/login/route.ts — lives in exactly one place.
 */
@Injectable()
export class CredentialsService {
  constructor(
    private readonly users: UsersService,
    private readonly rateLimit: RateLimitService,
  ) {}

  /** Throws ApiException (429/400/401) on any failure; returns the user on success. */
  async verify(rawEmail: unknown, rawPassword: unknown, ip: string): Promise<LocalUser> {
    const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
    const password = typeof rawPassword === 'string' ? rawPassword : '';

    const rateByIp = await this.rateLimit.check(`restro_login_ip_${ip}`, 10, 15 * 60 * 1000);
    const rateByAccount = email
      ? await this.rateLimit.check(`restro_login_acc_${email}`, 6, 15 * 60 * 1000)
      : { allowed: true, remaining: 6, retryAfterSeconds: undefined };
    if (!rateByIp.allowed || !rateByAccount.allowed) {
      const waitTime = rateByAccount.retryAfterSeconds || rateByIp.retryAfterSeconds || 60;
      throw new ApiException(
        429,
        'RATE_LIMITED',
        `Too many unsuccessful login attempts. Please wait ${waitTime} seconds.`,
      );
    }

    if (!email || !EMAIL_RE.test(email)) {
      throw new ApiException(400, 'INVALID_EMAIL', 'Enter a valid email address.');
    }
    if (!password) {
      throw new ApiException(400, 'INVALID_PASSWORD', 'Please enter your password.');
    }

    const found = await this.users.findByEmail(email);
    if (!found) {
      await bcrypt.compare(password, DUMMY_HASH).catch(() => false);
      throw new ApiException(401, 'INVALID_LOGIN', INVALID_LOGIN);
    }

    // Legacy rows stored without hashing are accepted once (constant-time compare) and
    // immediately re-hashed.
    let isPasswordValid = false;
    const stored = found.passwordHash ?? '';
    if (/^\$2[aby]\$/.test(stored)) {
      isPasswordValid = await bcrypt.compare(password, stored);
    } else if (stored) {
      const a = Buffer.from(stored);
      const b = Buffer.from(password);
      isPasswordValid = a.length === b.length && timingSafeEqual(a, b);
      if (isPasswordValid) await this.users.updatePassword(found.email, await bcrypt.hash(password, 10));
    } else {
      await bcrypt.compare(password, DUMMY_HASH).catch(() => false);
    }

    if (!isPasswordValid) {
      throw new ApiException(401, 'INVALID_LOGIN', INVALID_LOGIN);
    }
    return found;
  }
}
