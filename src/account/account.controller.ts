/// <reference types="multer" />
import { Body, Controller, Delete, Get, HttpCode, Patch, Post, Req, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { BIO_MAX_CHARS, isAiConfigured, summarizeBio } from '../ai/neevcloud.js';
import { CombinedAuthGuard } from '../auth/combined-auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { SessionUser } from '../auth/session.service.js';
import { ApiException } from '../common/envelope/api.exception.js';
import { RateLimitService } from '../rate-limit/rate-limit.service.js';
import { AccountService, type ProfileInput } from './account.service.js';

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const EMAIL_RE = /^\S+@\S+\.\S+$/;
const RESEND_COOLDOWN_SECONDS = 30;
const clientIp = (req: Request) =>
  (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0].trim() || (req.headers['x-real-ip'] as string | undefined) || 'unknown-client';

/** Signed-in user's own account. */
@Controller('account')
@UseGuards(CombinedAuthGuard)
export class AccountController {
  constructor(
    private readonly account: AccountService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Get('profile')
  getProfile(@CurrentUser() user: SessionUser) {
    return this.account.getProfile(user.id);
  }

  @Patch('profile')
  updateProfile(@CurrentUser() user: SessionUser, @Body() body: ProfileInput) {
    return this.account.updateProfile(user.id, body ?? {});
  }

  @Post('profile/avatar')
  @UseInterceptors(FileInterceptor('file'))
  uploadAvatar(@CurrentUser() user: SessionUser, @UploadedFile() file: Express.Multer.File) {
    assertImage(file);
    return this.account.setAvatar(user.id, file.buffer);
  }

  @Delete('profile/avatar')
  removeAvatar(@CurrentUser() user: SessionUser) {
    return this.account.setAvatar(user.id, null);
  }

  @Post('password')
  @HttpCode(200)
  async changePassword(@CurrentUser() user: SessionUser, @Body() body: { currentPassword?: unknown; newPassword?: unknown }) {
    await this.account.changePassword(user.id, body?.currentPassword, body?.newPassword);
    return undefined;
  }

  @Post('profile/summarize-bio')
  @HttpCode(200)
  async summarizeBio(@CurrentUser() user: SessionUser, @Body() body: { text?: unknown }) {
    if (!isAiConfigured()) throw new ApiException(503, 'AI_NOT_CONFIGURED', "AI summarize isn't configured yet.");
    const rate = await this.rateLimit.check(`restro_summarize_bio_${user.id}`, 10, 15 * 60 * 1000);
    if (!rate.allowed) throw new ApiException(429, 'RATE_LIMITED', `Too many requests. Please wait ${rate.retryAfterSeconds ?? 60} seconds.`);
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text) throw new ApiException(400, 'EMPTY_TEXT', 'Nothing to summarize yet.');
    try {
      return { summary: await summarizeBio(text, BIO_MAX_CHARS) };
    } catch (err) {
      throw new ApiException(502, 'AI_ERROR', err instanceof Error ? err.message : 'AI request failed.');
    }
  }
}

/** Public (signed-out) forgot-password flow. Never reveals whether an email has an account. */
@Controller('auth/password')
export class PasswordResetController {
  constructor(
    private readonly account: AccountService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Post('forgot')
  @HttpCode(200)
  async forgot(@Body() body: { email?: unknown }, @Req() req: Request) {
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const byIp = await this.rateLimit.check(`restro_forgot_ip_${clientIp(req)}`, 10, 15 * 60 * 1000);
    const byAccount = email ? await this.rateLimit.check(`restro_forgot_acc_${email}`, 4, 15 * 60 * 1000) : { allowed: true };
    if (!byIp.allowed || !byAccount.allowed) throw new ApiException(429, 'RATE_LIMITED', 'Too many requests. Please wait a few minutes.');
    const cooldown = email ? await this.rateLimit.check(`restro_forgot_resend_${email}`, 1, RESEND_COOLDOWN_SECONDS * 1000) : { allowed: true };
    if (!cooldown.allowed) {
      throw new ApiException(429, 'RESEND_COOLDOWN', `Please wait ${RESEND_COOLDOWN_SECONDS} seconds before requesting another code.`);
    }
    const result = email && EMAIL_RE.test(email) ? await this.account.requestPasswordReset(email) : {};
    return {
      message: "If that email has an account, we've sent a 6-digit code to it.",
      resendAfterSeconds: RESEND_COOLDOWN_SECONDS,
      ...result,
    };
  }

  @Post('verify')
  @HttpCode(200)
  async verify(@Body() body: { email?: unknown; otp?: unknown }, @Req() req: Request) {
    const rate = await this.rateLimit.check(`restro_forgot_verify_ip_${clientIp(req)}`, 20, 15 * 60 * 1000);
    if (!rate.allowed) throw new ApiException(429, 'RATE_LIMITED', `Too many attempts. Please wait ${rate.retryAfterSeconds ?? 60} seconds.`);
    await this.account.verifyPasswordReset(str(body?.email).toLowerCase(), str(body?.otp));
    return { verified: true };
  }

  @Post('reset')
  @HttpCode(200)
  async reset(@Body() body: { email?: unknown; otp?: unknown; newPassword?: unknown }, @Req() req: Request) {
    const rate = await this.rateLimit.check(`restro_reset_ip_${clientIp(req)}`, 10, 15 * 60 * 1000);
    if (!rate.allowed) throw new ApiException(429, 'RATE_LIMITED', `Too many attempts. Please wait ${rate.retryAfterSeconds ?? 60} seconds.`);
    await this.account.resetPassword(str(body?.email).toLowerCase(), str(body?.otp), typeof body?.newPassword === 'string' ? body.newPassword : '');
    return { message: 'Password updated. Please sign in.' };
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export function assertImage(file: Express.Multer.File | undefined): asserts file is Express.Multer.File {
  if (!file) throw new ApiException(400, 'NO_FILE', 'No file was uploaded.');
  if (!IMAGE_TYPES.has(file.mimetype)) throw new ApiException(400, 'INVALID_TYPE', 'Please upload a JPG, PNG or WEBP image.');
  if (file.size > 5 * 1024 * 1024) throw new ApiException(400, 'TOO_LARGE', 'Image must be 5MB or smaller.');
}
