import { Injectable, NotFoundException } from '@nestjs/common';
import { WhatsAppConfigService } from './whatsapp-config.service.js';
import { WhatsAppContactResponse } from './dto.js';

const SUBJECTS: Record<string, string> = {
  fr: 'Renseignement dossier TrustMove',
  ar: 'استفسار بخصوص ملف TrustMove',
  en: 'TrustMove request information',
};

@Injectable()
export class WhatsAppService {
  constructor(private config: WhatsAppConfigService) {}

  async getContact(
    locale: string = 'fr',
    reference?: string,
  ): Promise<WhatsAppContactResponse> {
    // All business configuration comes from Supabase via the config service.
    // No process.env fallback exists by design.
    const cfg = await this.config.getConfiguration();
    if (!cfg.configured || !cfg.isActive || !cfg.phone) {
      throw new NotFoundException('Numéro WhatsApp non configuré');
    }

    const lang = ['fr', 'ar', 'en'].includes(locale) ? locale : 'fr';

    const messageTemplate = cfg.messages[lang] ?? cfg.messages.fr;
    const message = reference
      ? messageTemplate.replace('{REFERENCE}', reference)
      : messageTemplate;

    const encodedMessage = encodeURIComponent(message);
    const whatsappUrl = `https://wa.me/${cfg.phone
      .replace(/\s/g, '')
      .replace('+', '')}?text=${encodedMessage}`;

    // Business hours are evaluated in the configured timezone
    // (whatsapp_settings.timezone, default Africa/Tunis) — never the
    // server's local timezone.
    const now = new Date();
    const local = new Date(
      now.toLocaleString('en-US', { timeZone: cfg.timezone }),
    );
    const day = local.getDay(); // 0 = Sunday, 6 = Saturday
    const hour = local.getHours() + local.getMinutes() / 60;
    const isBusinessHours =
      cfg.workingDays.includes(day) &&
      hour >= cfg.openHour &&
      hour < cfg.closeHour;

    return {
      phone: cfg.phone,
      whatsappUrl,
      message,
      locale: lang,
      reference,
      subject: SUBJECTS[lang],
      businessHours: isBusinessHours,
      offlineMessage: isBusinessHours ? undefined : cfg.offlineMessages[lang],
      openHour: cfg.openHour,
      closeHour: cfg.closeHour,
      workingDays: cfg.workingDays,
    };
  }
}
