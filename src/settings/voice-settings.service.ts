import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

const LANGUAGES = ['english', 'hinglish', 'hindi'];
const GENDERS = ['male', 'female'];
const SOURCES = ['all', 'dine_in', 'online', 'platforms'];
const DETAIL_LEVELS = ['full', 'short'];
const SOUNDS = ['beep_voice', 'voice_only'];

const SELECT = {
  enabled: true, language: true, voiceGender: true, voiceName: true, orderSource: true, volume: true,
  repeatCount: true, detailLevel: true, newOrderSound: true, announceCancellation: true, announceModification: true,
} as const;

/** New-order voice announcement preferences, one row per tenant, created with defaults on first read. */
@Injectable()
export class VoiceSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  get(tenantId: string) {
    return this.prisma.withTenant(tenantId, (tx) =>
      tx.voiceAnnouncementSetting.upsert({ where: { tenantId }, create: { tenantId }, update: {}, select: SELECT }),
    );
  }

  update(tenantId: string, body: Record<string, unknown>) {
    const oneOf = (v: unknown, options: string[], fallback: string) => (options.includes(v as string) ? (v as string) : fallback);
    const data = {
      enabled: Boolean(body?.enabled),
      language: oneOf(body?.language, LANGUAGES, 'english'),
      voiceGender: oneOf(body?.voiceGender, GENDERS, 'female'),
      voiceName: typeof body?.voiceName === 'string' && body.voiceName.trim() ? body.voiceName.trim().slice(0, 100) : null,
      orderSource: oneOf(body?.orderSource, SOURCES, 'all'),
      volume: Math.min(100, Math.max(0, Math.round(Number(body?.volume) || 0))),
      repeatCount: Math.min(3, Math.max(1, Math.round(Number(body?.repeatCount) || 1))),
      detailLevel: oneOf(body?.detailLevel, DETAIL_LEVELS, 'short'),
      newOrderSound: oneOf(body?.newOrderSound, SOUNDS, 'beep_voice'),
      announceCancellation: Boolean(body?.announceCancellation),
      announceModification: Boolean(body?.announceModification),
      updatedAt: new Date(),
    };
    return this.prisma.withTenant(tenantId, (tx) =>
      tx.voiceAnnouncementSetting.upsert({ where: { tenantId }, create: { tenantId, ...data }, update: data, select: SELECT }),
    );
  }
}
