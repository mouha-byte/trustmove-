import { Injectable } from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';

/**
 * Database-backed WhatsApp consultation configuration.
 *
 * STRICT RULE: business configuration comes from Supabase only — never from
 * process.env. Two stores are consulted, in this precedence order:
 *
 *   1. whatsapp_settings singleton (rich config: per-locale messages,
 *      reception hours, working days, timezone, is_active)
 *   2. app_settings whatsapp_* keys (the Réglages frontend contract)
 *   3. Built-in code defaults for non-sensitive fields (messages, hours).
 *      The phone number has NO fallback: an unconfigured number yields
 *      `configured: false` and callers must fail gracefully.
 *
 * Reads are cached for a short TTL; AdminSettingsService.invalidate() is called
 * after every Réglages WhatsApp update so changes propagate immediately.
 */

export interface WhatsAppConfiguration {
  /** False when no official number is stored anywhere — callers must 404. */
  configured: boolean;
  /** whatsapp_settings.is_active === false disables the channel entirely. */
  isActive: boolean;
  phone: string;
  openHour: number;
  closeHour: number;
  workingDays: number[];
  timezone: string;
  /** Consultation message template per locale (may contain {REFERENCE}). */
  messages: Record<string, string>;
  /** Message shown outside business hours, per locale. */
  offlineMessages: Record<string, string>;
}

const LOCALES = ['fr', 'ar', 'en'] as const;

const DEFAULT_TIMEZONE = 'Africa/Tunis';
const DEFAULT_OPEN_HOUR = 9;
const DEFAULT_CLOSE_HOUR = 18;
const DEFAULT_WORKING_DAYS = [1, 2, 3, 4, 5]; // Mon–Fri

// Last-resort copy used only when neither store defines a message. These are
// generic localized templates, not business configuration.
const FALLBACK_MESSAGES: Record<string, string> = {
  fr: 'Bonjour TrustMove, je souhaite une consultation gratuite.',
  ar: 'مرحباً TrustMove، أود الحصول على استشارة مجانية.',
  en: 'Hello TrustMove, I would like a free consultation.',
};
const FALLBACK_OFFLINE_MESSAGES: Record<string, string> = {
  fr: "Hors des horaires d'ouverture : l'équipe vous répondra à la réouverture.",
  ar: 'خارج ساعات العمل: سيرد عليكم الفريق عند إعادة الفتح.',
  en: 'Outside business hours: the team will reply when we reopen.',
};

function parseHm(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const m = value.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return Number(m[1]) + Number(m[2]) / 60;
}

function hourOnly(value: unknown): number | null {
  const n = parseHm(value);
  return n === null ? null : Math.floor(n);
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

@Injectable()
export class WhatsAppConfigService {
  private static readonly CACHE_TTL_MS = 60_000;
  private cache: { config: WhatsAppConfiguration; expiresAt: number } | null =
    null;

  constructor(private supabase: SupabaseService) {}

  /** Drop the cached configuration (called after admin updates). */
  invalidate(): void {
    this.cache = null;
  }

  async getConfiguration(): Promise<WhatsAppConfiguration> {
    const cached = this.cache;
    if (cached && cached.expiresAt > Date.now()) {
      return cached.config;
    }
    const config = await this.load();
    this.cache = {
      config,
      expiresAt: Date.now() + WhatsAppConfigService.CACHE_TTL_MS,
    };
    return config;
  }

  private async load(): Promise<WhatsAppConfiguration> {
    const keys = [
      'whatsapp_number',
      'whatsapp_message',
      'whatsapp_open_hour',
      'whatsapp_close_hour',
      'whatsapp_off_hours_message',
    ];
    const [waSettings, ...settings] = await Promise.all([
      this.supabase.findWhatsappSettings().catch(() => null),
      ...keys.map((k) => this.supabase.getAppSetting(k).catch(() => null)),
    ]);
    const [appNumber, appMessage, appOpen, appClose, appOffline] = settings;

    const phone =
      nonEmptyString(waSettings?.phone_number) ??
      nonEmptyString(appNumber?.value) ??
      '';

    const openHour =
      hourOnly(waSettings?.reception_start) ??
      this.appHour(appOpen, DEFAULT_OPEN_HOUR);
    const closeHour =
      hourOnly(waSettings?.reception_end) ??
      this.appHour(appClose, DEFAULT_CLOSE_HOUR);

    const workingDays =
      Array.isArray(waSettings?.working_days) &&
      waSettings.working_days.length > 0
        ? waSettings.working_days.filter((d: unknown) => Number.isInteger(d))
        : [...DEFAULT_WORKING_DAYS];

    const timezone = nonEmptyString(waSettings?.timezone) ?? DEFAULT_TIMEZONE;

    const messages: Record<string, string> = {};
    const offlineMessages: Record<string, string> = {};
    for (const locale of LOCALES) {
      messages[locale] =
        nonEmptyString(waSettings?.default_message?.[locale]) ??
        nonEmptyString(appMessage?.value) ??
        FALLBACK_MESSAGES[locale];
      offlineMessages[locale] =
        nonEmptyString(waSettings?.outside_hours_message?.[locale]) ??
        nonEmptyString(appOffline?.value) ??
        FALLBACK_OFFLINE_MESSAGES[locale];
    }

    return {
      configured: phone.length > 0,
      isActive: waSettings?.is_active !== false,
      phone,
      openHour,
      closeHour,
      workingDays,
      timezone,
      messages,
      offlineMessages,
    };
  }

  /** app_settings hour values are stored as jsonb strings ('9', '18'). */
  private appHour(row: any, fallback: number): number {
    const n = Number(row?.value);
    return Number.isInteger(n) && n >= 0 && n <= 24 ? n : fallback;
  }
}
