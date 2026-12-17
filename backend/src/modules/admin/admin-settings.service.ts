import {
  Injectable,
  Logger,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';
import { AppCacheService } from '../../database/app-cache.service.js';
import { UpdateSettingDto } from './dto/admin.dto.js';
import { WhatsAppConfigService } from '../whatsapp/whatsapp-config.service.js';

// ============================================
// APP SETTINGS — whitelisted keys & validators
// ============================================
// PATCH /admin/settings only accepts keys declared here. Each validator
// receives the raw string value and returns the normalized value to store.
// Unknown keys are rejected so admins cannot inject arbitrary configuration.

// Canonical values match the frontend contract ('percent'/'fixed').
// 'percentage' is accepted as a legacy alias and normalized to 'percent'.
const FEE_MODE_VALUES = ['fixed', 'percent'] as const;
const FEE_MODE_ALIASES: Record<string, string> = { percentage: 'percent' };

function parseMoney(raw: string, field: string): string {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000) {
    throw new BadRequestException(`${field} doit être un montant positif (≤ 1 000 000)`);
  }
  return String(n);
}

function parsePercent(raw: string): string {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    throw new BadRequestException('Pourcentage invalide (0 à 100 attendu)');
  }
  return String(n);
}

function parseHour(raw: string, field: string, max = 23): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > max) {
    throw new BadRequestException(`${field} doit être un entier entre 0 et ${max}`);
  }
  return n;
}

function parseMessage(raw: string, field: string): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    throw new BadRequestException(`${field} ne peut pas être vide`);
  }
  if (trimmed.length > 2000) {
    throw new BadRequestException(`${field} dépasse 2000 caractères`);
  }
  return trimmed;
}

function parseWhatsappNumber(raw: string): string {
  const digits = String(raw ?? '').replace(/\D/g, '');
  // E.164 without '+': 8–15 digits. Rejected rather than silently repaired.
  if (!/^\d{8,15}$/.test(digits) || digits !== String(raw ?? '').trim()) {
    throw new BadRequestException(
      'Numéro WhatsApp invalide : chiffres uniquement, format international sans « + » (8-15 chiffres)',
    );
  }
  return digits;
}

const APP_SETTING_VALIDATORS: Record<string, (v: string) => string> = {
  trustmove_fee_mode: (v) => {
    const normalized = FEE_MODE_ALIASES[v] ?? v;
    if (!(FEE_MODE_VALUES as readonly string[]).includes(normalized)) {
      throw new BadRequestException(
        `Mode de redevance invalide : ${FEE_MODE_VALUES.join(' ou ')} attendu`,
      );
    }
    return normalized;
  },
  trustmove_fee_fixed_tnd: (v) => parseMoney(v, 'Montant fixe'),
  trustmove_fee_percent: parsePercent,
  trustmove_fee_min_tnd: (v) => parseMoney(v, 'Montant minimum'),
  whatsapp_number: parseWhatsappNumber,
  whatsapp_message: (v) => parseMessage(v, 'Message WhatsApp'),
  whatsapp_open_hour: (v) => String(parseHour(v, "Heure d'ouverture")),
  whatsapp_close_hour: (v) => String(parseHour(v, 'Heure de fermeture', 24)),
  whatsapp_off_hours_message: (v) =>
    parseMessage(v, 'Message hors horaires'),
};

const WHATSAPP_SYNC_KEYS = new Set([
  'whatsapp_number',
  'whatsapp_message',
  'whatsapp_open_hour',
  'whatsapp_close_hour',
  'whatsapp_off_hours_message',
]);

/**
 * Platform settings administration: whitelisted app_settings keys plus the
 * WhatsApp business configuration mirrored into whatsapp_settings.
 * Separated from AdminService, which owns provider verification and
 * document review workflows.
 */
@Injectable()
export class AdminSettingsService {
  private readonly logger = new Logger(AdminSettingsService.name);

  constructor(
    private supabase: SupabaseService,
    @Optional() private whatsappConfig?: WhatsAppConfigService,
    // Optional: unit tests construct the service without the Redis module.
    @Optional() private appCache?: AppCacheService,
  ) {}

  async getSettings() {
    const result = await this.supabase.findMany<any>('app_settings', {
      orderBy: [{ column: 'key', ascending: true }],
      pageSize: 200,
    });
    // Normalize legacy values so the frontend sees its canonical contract
    // (e.g. trustmove_fee_mode 'percentage' -> 'percent').
    return (result.data ?? []).map((row: any) => {
      if (
        row?.key === 'trustmove_fee_mode' &&
        row?.value === 'percentage'
      ) {
        return { ...row, value: 'percent' };
      }
      return row;
    });
  }

  async updateSetting(dto: UpdateSettingDto, adminId: string) {
    const validator = APP_SETTING_VALIDATORS[dto.key];
    if (!validator) {
      throw new BadRequestException(
        `Clé de réglage non autorisée : ${dto.key}. Clés acceptées : ${Object.keys(APP_SETTING_VALIDATORS).join(', ')}`,
      );
    }
    const value = validator(dto.value);

    // Opening hour must stay before closing hour. Overnight schedules are not
    // supported by whatsapp_settings (reception_start < reception_end), so the
    // pair is validated against the currently effective counterpart value.
    if (dto.key === 'whatsapp_open_hour' || dto.key === 'whatsapp_close_hour') {
      await this.assertWhatsappHoursCoherent(dto.key, Number(value));
    }

    const saved = await this.supabase.setAppSetting({
      key: dto.key,
      value,
      updatedBy: adminId,
    });

    // The public WhatsApp contact endpoint reads whatsapp_settings (with
    // app_settings whatsapp_number as fallback). Mirror the Réglages WhatsApp
    // keys into that singleton so saved values actually take effect.
    if (WHATSAPP_SYNC_KEYS.has(dto.key)) {
      await this.syncWhatsappSettings(dto.key, value, adminId);
    }
    // app_settings reads are cached (getAppSetting / findPublicAppSettings);
    // drop them so the new value is visible immediately.
    await this.appCache?.invalidateSettings();
    return saved;
  }

  private async effectiveWhatsappHour(which: 'open' | 'close'): Promise<number> {
    const key = which === 'open' ? 'whatsapp_open_hour' : 'whatsapp_close_hour';
    const row = await this.supabase.getAppSetting(key).catch(() => null);
    const raw = row?.value;
    const n = Number(typeof raw === 'string' ? raw : raw ?? NaN);
    return Number.isFinite(n) ? n : which === 'open' ? 9 : 18;
  }

  private async assertWhatsappHoursCoherent(
    changedKey: 'whatsapp_open_hour' | 'whatsapp_close_hour',
    value: number,
  ) {
    const open =
      changedKey === 'whatsapp_open_hour'
        ? value
        : await this.effectiveWhatsappHour('open');
    const close =
      changedKey === 'whatsapp_close_hour'
        ? value
        : await this.effectiveWhatsappHour('close');
    if (!(open < close)) {
      throw new BadRequestException(
        `Heure d'ouverture (${open}h) doit être strictement inférieure à l'heure de fermeture (${close}h)`,
      );
    }
  }

  /**
   * Mirrors a Réglages WhatsApp app_setting into the whatsapp_settings
   * singleton consumed by WhatsAppService.getContact. The table may be
   * empty in some environments — the row is created on first sync. Failures
   * are logged, not thrown: app_settings remains the authoritative store for
   * the frontend contract and whatsapp_number still works as fallback.
   */
  private async syncWhatsappSettings(
    key: string,
    value: string,
    adminId: string,
  ) {
    try {
      const patch: Record<string, any> = {
        updated_by: adminId,
        updated_at: new Date().toISOString(),
      };
      if (key === 'whatsapp_number') {
        patch.phone_number = value;
      } else if (key === 'whatsapp_message') {
        patch.default_message = { fr: value, ar: value, en: value };
      } else if (key === 'whatsapp_off_hours_message') {
        patch.outside_hours_message = { fr: value, ar: value, en: value };
      } else if (key === 'whatsapp_open_hour') {
        patch.reception_start = `${String(value).padStart(2, '0')}:00`;
      } else if (key === 'whatsapp_close_hour') {
        patch.reception_end = `${String(value).padStart(2, '0')}:00`;
      }

      const existing = await this.supabase.findWhatsappSettings();
      if (existing?.id != null) {
        await this.supabase.updateWhatsappSettings(existing.id, patch);
      } else {
        await this.supabase.insert('whatsapp_settings', { id: 1, ...patch });
      }
      // Make the new values effective immediately — the public contact
      // endpoint reads through WhatsAppConfigService's short-lived cache.
      this.whatsappConfig?.invalidate();
    } catch (err) {
      this.logger.error(
        `syncWhatsappSettings(${key}) failed: ${(err as Error)?.message}`,
      );
    }
  }

  /** Effective WhatsApp contact configuration for the Réglages UI. */
  async getWhatsappSettings() {
    const [row, phoneSetting] = await Promise.all([
      this.supabase.findWhatsappSettings().catch(() => null),
      this.supabase.getAppSetting('whatsapp_number').catch(() => null),
    ]);
    return {
      ...(row ?? {}),
      // app_settings whatsapp_number is the fallback used by getContact.
      appSettingNumber: phoneSetting?.value ?? null,
      configured: Boolean(row?.phone_number || phoneSetting?.value),
    };
  }
}
