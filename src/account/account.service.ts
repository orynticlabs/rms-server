import { Injectable } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { createHash, randomInt } from 'node:crypto';
import { BIO_MAX_CHARS } from '../ai/neevcloud.js';
import { ApiException } from '../common/envelope/api.exception.js';
import { isMailerConfigured, sendMail } from '../mail/mailer.js';
import { renderOrynticLabsEmail } from '../mail/mail-template.js';
import { isImageKitConfigured, uploadSingleImage } from '../media/imagekit.js';
import { AuthPrismaService } from '../prisma/auth-prisma.service.js';

const OTP_TTL_MINUTES = 10;
const MAX_OTP_ATTEMPTS = 5;
const hash = (v: string) => createHash('sha256').update(v).digest('hex');

export interface ProfileInput {
  name?: unknown;
  phone?: unknown;
  bio?: unknown;
  country?: unknown;
  jobTitle?: unknown;
}

/** Signed-in user's own profile + the forgot-password OTP flow (ported from the old frontend's
 * app/api/profile/* and app/api/auth/{forgot,reset}-password routes). Users have no RLS
 * (identity layer), so the plain client is used, always filtered by the caller's own id. */
@Injectable()
export class AccountService {
  constructor(private readonly prisma: AuthPrismaService) {}

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { tenant: { select: { id: true, businessName: true, displayId: true } } },
    });
    return toProfile(user);
  }

  async updateProfile(userId: string, input: ProfileInput) {
    const optional = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) throw new ApiException(400, 'INVALID_NAME', 'Name is required.');
    const bio = optional(input.bio);
    if (bio && bio.length > BIO_MAX_CHARS) {
      throw new ApiException(400, 'BIO_TOO_LONG', `About must be ${BIO_MAX_CHARS} characters or fewer.`);
    }
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        name,
        phone: optional(input.phone),
        bio,
        country: optional(input.country) ?? 'India',
        ...(input.jobTitle !== undefined ? { jobTitle: optional(input.jobTitle) } : {}),
        updatedAt: new Date(),
      },
      include: { tenant: { select: { id: true, businessName: true, displayId: true } } },
    });
    return toProfile(user);
  }

  async setAvatar(userId: string, buffer: Buffer | null) {
    let avatarUrl: string | null = null;
    if (buffer) {
      if (!isImageKitConfigured()) throw new ApiException(503, 'STORAGE_NOT_CONFIGURED', "Photo storage isn't configured.");
      avatarUrl = await uploadSingleImage('avatars', userId, buffer, 'w-512,h-512,fo-face');
    }
    await this.prisma.user.update({ where: { id: userId }, data: { avatarUrl, updatedAt: new Date() } });
    return { avatarUrl };
  }

  async changePassword(userId: string, currentPassword: unknown, newPassword: unknown) {
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      throw new ApiException(400, 'WEAK_PASSWORD', 'Password must be at least 8 characters.');
    }
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (typeof currentPassword !== 'string' || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
      throw new ApiException(400, 'WRONG_PASSWORD', 'Current password is incorrect.');
    }
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await bcrypt.hash(newPassword, 10), updatedAt: new Date() } });
  }

  // ── forgot password ──────────────────────────────────────────────────────────────────────

  /** Always resolves without revealing whether the email exists. Returns the code only in dev
   * when SMTP isn't configured, so the flow is testable locally. */
  async requestPasswordReset(email: string): Promise<{ devOtp?: string }> {
    const user = await this.prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
    if (!user) return {};
    const otp = randomInt(0, 1_000_000).toString().padStart(6, '0');
    await this.prisma.passwordResetOtp.create({
      data: { userId: user.id, otpHash: hash(otp), expiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60_000) },
    });
    if (isMailerConfigured()) {
      const html = renderOrynticLabsEmail({
        heading: 'Reset your password',
        paragraphs: ['Use this code to reset your Restaurant & Café OS password.'],
        code: otp,
        footnote: `This code expires in ${OTP_TTL_MINUTES} minutes.`,
      });
      await sendMail(
        user.email,
        'Your password reset code',
        `Your Restaurant & Café OS password reset code is ${otp}. It expires in ${OTP_TTL_MINUTES} minutes. If you didn't request this, ignore this email.`,
        html,
      ).catch((err) => console.error('Password reset email failed to send:', err));
      return {};
    }
    console.warn(`SMTP not configured — password reset OTP for ${user.email}: ${otp}`);
    return process.env.NODE_ENV === 'production' ? {} : { devOtp: otp };
  }

  async verifyPasswordReset(email: string, otp: string): Promise<{ userId: string; otpId: string }> {
    const invalid = () => new ApiException(400, 'INVALID_CODE', 'Incorrect or expired code.');
    if (!/^\d{6}$/.test(otp)) throw invalid();
    const user = await this.prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
    if (!user) throw invalid();
    const row = await this.prisma.passwordResetOtp.findFirst({
      where: { userId: user.id, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!row) throw new ApiException(400, 'INVALID_CODE', 'No active code. Request a new one.');
    if (row.expiresAt < new Date()) throw new ApiException(400, 'INVALID_CODE', 'That code expired. Request a new one.');
    if (row.attempts >= MAX_OTP_ATTEMPTS) throw new ApiException(400, 'INVALID_CODE', 'Too many attempts. Request a new one.');
    if (row.otpHash !== hash(otp)) {
      await this.prisma.passwordResetOtp.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
      throw new ApiException(400, 'INVALID_CODE', 'Incorrect code.');
    }
    return { userId: user.id, otpId: row.id };
  }

  async resetPassword(email: string, otp: string, newPassword: string) {
    if (newPassword.length < 8) throw new ApiException(400, 'WEAK_PASSWORD', 'Password must be at least 8 characters.');
    const { userId, otpId } = await this.verifyPasswordReset(email, otp);
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await bcrypt.hash(newPassword, 10), updatedAt: now } }),
      this.prisma.passwordResetOtp.update({ where: { id: otpId }, data: { consumedAt: now } }),
      // Sign out everywhere: web sessions and desktop refresh tokens.
      this.prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } }),
      this.prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } }),
    ]);
  }
}

function toProfile(user: {
  id: string; name: string; email: string; phone: string | null; jobTitle: string | null; bio: string | null;
  avatarUrl: string | null; country: string; displayId: string | null;
  tenant: { id: string; businessName: string; displayId: string | null };
}) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    jobTitle: user.jobTitle,
    bio: user.bio,
    avatarUrl: user.avatarUrl,
    country: user.country,
    userDisplayId: user.displayId,
    tenant: { id: user.tenant.id, businessName: user.tenant.businessName, restaurantDisplayId: user.tenant.displayId },
  };
}
