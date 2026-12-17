import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailTemplateKey } from './email.types.js';
import { EMAIL_LOGO_CID, loadEmailLogo } from './email-logo.js';

type EmailLanguage = 'fr' | 'ar' | 'en';

interface TemplateData {
  [key: string]: string | number | boolean | null | undefined;
}

interface RenderedTemplate {
  subject: string;
  html: string;
  text: string;
}

type EmailBlock =
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'note'; text: string }
  | { type: 'warning'; text: string }
  | { type: 'otp'; label?: string }
  | { type: 'button'; label: string; url: string }
  | {
      type: 'fields';
      items: Array<{ label: string; value: string }>;
    };

interface EmailCopy {
  subject: string;
  blocks: EmailBlock[];
  /** When true, the shared footer renders without website/support links. */
  noFooterLinks?: boolean;
}

const heading = (text: string): EmailBlock => ({ type: 'heading', text });
const paragraph = (text: string): EmailBlock => ({ type: 'paragraph', text });
const note = (text: string): EmailBlock => ({ type: 'note', text });
const warning = (text: string): EmailBlock => ({ type: 'warning', text });
const otp = (label?: string): EmailBlock => ({ type: 'otp', label });
const button = (label: string, url: string): EmailBlock => ({
  type: 'button',
  label,
  url,
});
const fields = (
  items: Array<{ label: string; value: string }>,
): EmailBlock => ({ type: 'fields', items });

const FONT_STACK = "'Segoe UI',Tahoma,Arial,sans-serif";

const BRAND = {
  name: 'TrustMove',
  navy: '#08294A',
  navyDeep: '#041F38',
  red: '#B81D18',
  redSoft: '#FDF2F1',
  page: '#FAFAFA',
  card: '#FFFFFF',
  footerBg: '#F7F9FC',
  text: '#22313F',
  muted: '#64748B',
  border: '#E4E9F0',
  otpBg: '#F2F6FB',
  otpBorder: '#D9E4F2',
  tagline: {
    fr: 'Plateforme de dédouanement et de transport international',
    ar: 'منصة التخليص الجمركي والنقل الدولي',
    en: 'Customs clearance & international transport platform',
  } as Record<EmailLanguage, string>,
  footerBrand: {
    fr: 'TrustMove Tunisia',
    ar: 'TrustMove تونس',
    en: 'TrustMove Tunisia',
  } as Record<EmailLanguage, string>,
  footerLinks: {
    website: {
      fr: 'Visiter TrustMove',
      ar: 'زيارة TrustMove',
      en: 'Visit TrustMove',
    } as Record<EmailLanguage, string>,
    support: {
      fr: 'Support',
      ar: 'الدعم',
      en: 'Support',
    } as Record<EmailLanguage, string>,
  },
};

@Injectable()
export class EmailTemplateService {
  private readonly logger = new Logger(EmailTemplateService.name);
  private readonly defaultLanguage: EmailLanguage = 'fr';

  private logoUrl: string | null | undefined;
  private supportEmail = '';

  constructor(@Optional() private readonly config?: ConfigService) {}

  render(
    templateKey: EmailTemplateKey,
    language: string,
    data: TemplateData = {},
  ): RenderedTemplate {
    const lang = this.resolveLanguage(language);
    const copy = this.getCopy(templateKey, lang);
    const dir = lang === 'ar' ? 'rtl' : 'ltr';

    const bodyHtml = this.renderBlocks(copy.blocks, data, dir);
    const html = this.renderLayout(
      lang,
      dir,
      bodyHtml,
      copy.noFooterLinks === true,
    );
    const text = this.renderText(copy.blocks, data);

    return {
      subject: this.interpolate(copy.subject, data),
      html,
      text,
    };
  }

  private resolveLanguage(lang: string): EmailLanguage {
    const supported: EmailLanguage[] = ['fr', 'ar', 'en'];
    return supported.includes(lang as EmailLanguage)
      ? (lang as EmailLanguage)
      : this.defaultLanguage;
  }

  private getCopy(
    templateKey: EmailTemplateKey,
    lang: EmailLanguage,
  ): EmailCopy {
    const templates = this.copy[lang] ?? this.copy[this.defaultLanguage];
    const copy = templates[templateKey];

    if (copy) return copy;

    this.logger.warn(
      `Template not found for ${templateKey} in ${lang}, using WELCOME fallback`,
    );
    return (
      templates[EmailTemplateKey.WELCOME] ?? {
        subject: 'TrustMove',
        blocks: [paragraph('TrustMove')],
      }
    );
  }

  private interpolate(
    template: string,
    data: TemplateData,
    escapeHtml = false,
  ): string {
    return template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
      const value = data[key];
      if (value === undefined || value === null) return '';
      const str = String(value);
      return escapeHtml ? this.escapeHtml(str) : str;
    });
  }

  private escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private renderBlocks(
    blocks: EmailBlock[],
    data: TemplateData,
    dir: string,
  ): string {
    return blocks
      .map((block) => this.renderBlock(block, data, dir))
      .filter((html) => html.length > 0)
      .join('\n');
  }

  private renderBlock(
    block: EmailBlock,
    data: TemplateData,
    dir: string,
  ): string {
    switch (block.type) {
      case 'heading':
        return this.blockHeading(this.interpolate(block.text, data, true));
      case 'paragraph':
        return this.blockParagraph(this.interpolate(block.text, data, true));
      case 'note':
        return this.blockNote(this.interpolate(block.text, data, true));
      case 'warning':
        return this.blockWarning(this.interpolate(block.text, data, true), dir);
      case 'otp':
        return this.blockOtp(block.label, data);
      case 'button':
        return this.blockButton(block, data);
      case 'fields':
        return this.blockFields(block.items, data);
      default:
        return '';
    }
  }

  private blockHeading(text: string): string {
    if (!text.trim()) return '';
    return `<h1 style="margin:0 0 18px;font-family:${FONT_STACK};font-size:22px;line-height:1.35;font-weight:700;color:${BRAND.navy};">${text}</h1>`;
  }

  private blockParagraph(text: string): string {
    if (!text.trim()) return '';
    return `<p style="margin:0 0 16px;font-family:${FONT_STACK};font-size:15px;line-height:1.65;color:${BRAND.text};">${text}</p>`;
  }

  private blockNote(text: string): string {
    if (!text.trim()) return '';
    return `<p style="margin:0 0 16px;font-family:${FONT_STACK};font-size:13px;line-height:1.6;color:${BRAND.muted};">${text}</p>`;
  }

  private blockWarning(text: string, dir: string): string {
    if (!text.trim()) return '';
    const borderSide = dir === 'rtl' ? 'border-right' : 'border-left';
    const radius = dir === 'rtl' ? '8px 0 0 8px' : '0 8px 8px 0';
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;"><tr><td style="background-color:${BRAND.redSoft};${borderSide}:3px solid ${BRAND.red};border-radius:${radius};padding:14px 16px;">
      <p style="margin:0;font-family:${FONT_STACK};font-size:13px;line-height:1.6;color:${BRAND.text};">${text}</p>
    </td></tr></table>`;
  }

  private blockOtp(label: string | undefined, data: TemplateData): string {
    const code = this.interpolate('{{otp}}', data, true).trim();
    if (!code) return '';
    const labelHtml = label
      ? `<div style="font-family:${FONT_STACK};font-size:11px;font-weight:600;letter-spacing:1.5px;text-transform:uppercase;color:${BRAND.muted};margin-bottom:8px;">${this.escapeHtml(label)}</div>`
      : '';
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 20px;"><tr><td align="center" style="background-color:${BRAND.otpBg};border:1px solid ${BRAND.otpBorder};border-radius:10px;padding:22px 16px;">
      ${labelHtml}<div dir="ltr" style="font-family:${FONT_STACK};font-size:34px;font-weight:700;letter-spacing:10px;color:${BRAND.navy};line-height:1.2;">${code}</div>
    </td></tr></table>`;
  }

  private blockButton(
    block: { label: string; url: string },
    data: TemplateData,
  ): string {
    const url = this.interpolate(block.url, data, true).trim();
    const label = this.interpolate(block.label, data, true).trim();
    if (!url || !/^https?:\/\//i.test(url) || !label) return '';
    return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 22px;"><tr><td align="center" bgcolor="${BRAND.navy}" style="border-radius:8px;">
      <a href="${url}" target="_blank" style="display:inline-block;padding:14px 30px;font-family:${FONT_STACK};font-size:15px;font-weight:600;line-height:1.2;color:#FFFFFF;text-decoration:none;border-radius:8px;">${label}</a>
    </td></tr></table>`;
  }

  private blockFields(
    items: Array<{ label: string; value: string }>,
    data: TemplateData,
  ): string {
    const rows = items
      .map((item) => {
        const value = this.interpolate(item.value, data, true).trim();
        if (!value) return '';
        const label = this.interpolate(item.label, data, true).trim();
        return `<tr><td class="px" style="padding:11px 18px;font-family:${FONT_STACK};font-size:13px;line-height:1.5;color:${BRAND.muted};width:42%;vertical-align:top;border-bottom:1px solid #EDF1F5;">${label}</td><td style="padding:11px 18px;font-family:${FONT_STACK};font-size:14px;line-height:1.5;font-weight:600;color:${BRAND.navy};vertical-align:top;border-bottom:1px solid #EDF1F5;">${value}</td></tr>`;
      })
      .filter((row) => row.length > 0)
      .join('\n');
    if (!rows) return '';
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 20px;background-color:${BRAND.footerBg};border:1px solid ${BRAND.border};border-radius:10px;">
${rows}
    </table>`;
  }

  private resolveBrandAssets(): void {
    if (this.logoUrl !== undefined) return;

    // Logo priority:
    //  1. explicit EMAIL_LOGO_URL/BREVO override (escape hatch)
    //  2. absolute HTTPS URL on THIS backend's public asset route — the only
    //     form every email client (Gmail/Outlook/Apple Mail) renders reliably
    //  3. cid: inline attachment (Brevo does not officially support CID;
    //     kept as a best-effort fallback when no public URL is configured)
    //  4. text wordmark when the asset cannot be read at all
    const explicitLogo =
      this.config?.get<string>('brevo.logoUrl') ||
      this.config?.get<string>('email.logoUrl') ||
      '';
    const publicUrl = (
      this.config?.get<string>('app.publicUrl') || ''
    ).replace(/\/+$/, '');
    this.logoUrl = loadEmailLogo()
      ? explicitLogo ||
        (publicUrl
          ? `${publicUrl}/api/assets/logo.jpeg`
          : `cid:${EMAIL_LOGO_CID}`)
      : null;
    this.supportEmail = this.config?.get<string>('brevo.replyToEmail') || '';
  }

  private brandLogo(): string {
    this.resolveBrandAssets();
    if (this.logoUrl) {
      return `<img src="${this.escapeHtml(this.logoUrl)}" width="46" height="46" alt="TrustMove Tunisia" style="display:block;border:0;outline:none;text-decoration:none;height:46px;width:46px;">`;
    }
    return `<span style="font-family:${FONT_STACK};font-size:24px;font-weight:700;letter-spacing:0.3px;color:${BRAND.navy};white-space:nowrap;">Trust<span style="color:${BRAND.red};">Move</span></span>`;
  }

  private renderLayout(
    lang: EmailLanguage,
    dir: string,
    bodyHtml: string,
    suppressFooterLinks = false,
  ): string {
    const tagline = BRAND.tagline[lang] ?? BRAND.tagline.fr;
    const alignStart = dir === 'rtl' ? 'right' : 'left';
    const alignEnd = dir === 'rtl' ? 'left' : 'right';

    return `<!DOCTYPE html>
<html lang="${lang}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<title>${BRAND.name}</title>
<style>
  body,table,td,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}
  table,td{mso-table-lspace:0pt;mso-table-rspace:0pt;border-collapse:collapse;}
  img{-ms-interpolation-mode:bicubic;border:0;}
  a{text-decoration:none;}
  @media only screen and (max-width:620px){
    .container{width:100%!important;max-width:100%!important;}
    .px{padding-left:20px!important;padding-right:20px!important;}
    .h1{font-size:20px!important;line-height:1.3!important;}
  }
</style>
</head>
<body dir="${dir}" style="margin:0;padding:0;width:100%;background-color:${BRAND.page};">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${BRAND.name} — ${tagline}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${BRAND.page};">
  <tr>
    <td align="center" style="padding:32px 16px;">
      <table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;">
        <tr>
          <td style="background-color:${BRAND.card};border:1px solid ${BRAND.border};border-radius:12px;overflow:hidden;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              ${this.renderHeader(dir, tagline, alignStart, alignEnd)}
              <tr>
                <td class="px" style="background-color:${BRAND.card};padding:34px 32px 38px;font-family:${FONT_STACK};font-size:15px;line-height:1.65;color:${BRAND.text};">
                  ${bodyHtml}
                </td>
              </tr>
              ${this.renderFooter(lang, suppressFooterLinks)}
            </table>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
  }

  private renderHeader(
    dir: string,
    tagline: string,
    alignStart: string,
    alignEnd: string,
  ): string {
    return `<tr>
              <td class="px" style="background-color:${BRAND.card};padding:26px 32px 22px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td align="${alignStart}" style="font-family:${FONT_STACK};">${this.brandLogo()}</td>
                    <td align="${alignEnd}" style="font-family:${FONT_STACK};font-size:12px;line-height:1.5;color:${BRAND.muted};">${tagline}</td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="height:4px;line-height:4px;font-size:0;background-color:${BRAND.red};">&nbsp;</td>
            </tr>`;
  }

  private renderFooter(
    lang: EmailLanguage,
    suppressLinks = false,
  ): string {
    this.resolveBrandAssets();
    const year = new Date().getFullYear();
    const footerBrand = BRAND.footerBrand[lang] ?? BRAND.footerBrand.fr;
    const links = BRAND.footerLinks;
    const linkItems: string[] = [];

    // No website link in the footer — only the support contact.
    if (!suppressLinks && this.supportEmail) {
      const label = links.support[lang] ?? links.support.fr;
      linkItems.push(
        `<a href="mailto:${this.escapeHtml(this.supportEmail)}" style="font-family:${FONT_STACK};font-size:12px;font-weight:600;color:${BRAND.navy};text-decoration:underline;">${label} : ${this.escapeHtml(this.supportEmail)}</a>`,
      );
    }

    const linksHtml = linkItems.length
      ? `<tr><td align="center" style="padding:0 0 16px;font-family:${FONT_STACK};font-size:12px;line-height:1.8;color:${BRAND.muted};">${linkItems.join('<br>')}</td></tr>`
      : '';

    return `<tr>
              <td class="px" align="center" style="background-color:${BRAND.footerBg};border-top:1px solid ${BRAND.border};padding:24px 32px 28px;">
                <div style="width:32px;height:3px;line-height:3px;font-size:0;background-color:${BRAND.red};margin:0 auto 14px;">&nbsp;</div>
                <p style="margin:0 0 6px;font-family:${FONT_STACK};font-size:12px;line-height:1.6;color:${BRAND.muted};">${BRAND.tagline[lang] ?? BRAND.tagline.fr}</p>
                ${linksHtml}
                <p style="margin:0;font-family:${FONT_STACK};font-size:12px;line-height:1.6;color:${BRAND.muted};">&copy; ${year} ${footerBrand}</p>
              </td>
            </tr>`;
  }

  private renderText(blocks: EmailBlock[], data: TemplateData): string {
    const lines: string[] = [];

    for (const block of blocks) {
      switch (block.type) {
        case 'heading':
        case 'paragraph':
        case 'note':
        case 'warning':
          lines.push(block.text);
          break;
        case 'otp':
          lines.push('{{otp}}');
          break;
        case 'button': {
          const url = this.interpolate(block.url, data);
          if (url) lines.push(`${block.label}: ${url}`);
          break;
        }
        case 'fields': {
          const items = block.items
            .map(
              (item) =>
                `${item.label}: ${this.interpolate(item.value, data).trim()}`,
            )
            .filter((line) => !line.endsWith(': '));
          if (items.length) lines.push(items.join('\n'));
          break;
        }
      }
    }

    return this.interpolate(lines.join('\n\n'), data);
  }

  private readonly copy: Record<
    EmailLanguage,
    Partial<Record<EmailTemplateKey, EmailCopy>>
  > = {
    fr: {
      [EmailTemplateKey.WELCOME]: {
        subject: 'Bienvenue sur TrustMove',
        blocks: [
          heading('Bienvenue sur TrustMove'),
          paragraph(
            'Bienvenue sur TrustMove. Votre compte a été créé avec succès. Nous sommes ravis de vous accompagner.',
          ),
        ],
      },
      [EmailTemplateKey.EMAIL_VERIFICATION_OTP]: {
        subject: 'Votre code de vérification TrustMove',
        blocks: [
          heading('Vérifiez votre adresse email'),
          paragraph(
            'Merci de votre inscription. Voici votre code de vérification à 6 chiffres pour confirmer votre adresse email :',
          ),
          otp('Code de vérification'),
          paragraph('Ce code expire dans {{expiration}} minutes.'),
          warning(
            "Pour votre sécurité, ne partagez jamais ce code avec qui que ce soit. Si vous n'avez pas demandé ce code, vous pouvez ignorer cet email.",
          ),
        ],
      },
      [EmailTemplateKey.EMAIL_VERIFICATION_LINK]: {
        subject: 'Vérifiez votre adresse email - TrustMove',
        blocks: [
          heading('Vérifiez votre adresse email'),
          paragraph(
            'Merci de votre inscription. Confirmez votre adresse email en cliquant sur le bouton ci-dessous :',
          ),
          button('Vérifier mon adresse email', '{{verificationUrl}}'),
          note('Ce lien expire dans {{expirationHours}} heures.'),
          warning(
            "Si vous n'avez pas créé de compte TrustMove, vous pouvez ignorer cet email. Ne partagez pas ce lien avec des tiers.",
          ),
        ],
      },
      [EmailTemplateKey.PASSWORD_RESET_LINK]: {
        subject: 'Réinitialisation de votre mot de passe - TrustMove',
        blocks: [
          heading('Réinitialisez votre mot de passe'),
          paragraph(
            'Nous avons reçu une demande de réinitialisation de mot de passe pour votre compte. Cliquez sur le bouton ci-dessous pour choisir un nouveau mot de passe :',
          ),
          button('Réinitialiser mon mot de passe', '{{resetUrl}}'),
          note('Ce lien expire dans {{expirationMinutes}} minutes.'),
          warning(
            "Si vous n'avez pas demandé cette réinitialisation, vous pouvez ignorer cet email. Votre mot de passe actuel reste inchangé.",
          ),
        ],
      },
      [EmailTemplateKey.EMAIL_VERIFICATION_SUCCESS]: {
        subject: 'Email vérifié avec succès - TrustMove',
        blocks: [
          heading('Votre email est vérifié'),
          paragraph(
            'Votre adresse email a été vérifiée avec succès. Vous pouvez maintenant profiter de toutes les fonctionnalités TrustMove.',
          ),
        ],
      },
      [EmailTemplateKey.RESEND_VERIFICATION_OTP]: {
        subject: 'Nouveau code de vérification - TrustMove',
        blocks: [
          heading('Votre nouveau code de vérification'),
          paragraph(
            "Voici votre nouveau code de vérification à 6 chiffres. L'ancien code n'est plus valide.",
          ),
          otp('Code de vérification'),
          paragraph('Ce code expire dans {{expiration}} minutes.'),
          warning(
            "Pour votre sécurité, ne partagez jamais ce code avec qui que ce soit. Si vous n'avez pas demandé ce code, vous pouvez ignorer cet email.",
          ),
        ],
      },
      [EmailTemplateKey.PASSWORD_RESET_OTP]: {
        subject: 'Réinitialisation de mot de passe TrustMove',
        blocks: [
          heading('Réinitialisez votre mot de passe'),
          paragraph(
            'Vous avez demandé la réinitialisation de votre mot de passe. Voici votre code de vérification à 6 chiffres :',
          ),
          otp('Code de vérification'),
          paragraph('Ce code expire dans {{expiration}} minutes.'),
          warning(
            "Pour votre sécurité, ne partagez jamais ce code avec qui que ce soit. Si vous n'avez pas demandé cette réinitialisation, vous pouvez ignorer cet email.",
          ),
        ],
      },
      [EmailTemplateKey.PASSWORD_CHANGE_OTP]: {
        subject: 'Modification de mot de passe TrustMove',
        blocks: [
          heading('Modifiez votre mot de passe'),
          paragraph(
            'Vous avez demandé la modification de votre mot de passe. Voici votre code de vérification à 6 chiffres :',
          ),
          otp('Code de vérification'),
          paragraph('Ce code expire dans {{expiration}} minutes.'),
          warning(
            "Pour votre sécurité, ne partagez jamais ce code avec qui que ce soit. Si vous n'avez pas demandé cette modification, votre mot de passe n'a pas été modifié et vous pouvez ignorer cet email.",
          ),
        ],
      },
      [EmailTemplateKey.ACCOUNT_DELETION_OTP]: {
        subject: 'Vérification de suppression de compte TrustMove',
        blocks: [
          heading('Confirmez la suppression de votre compte'),
          paragraph(
            "Vous avez demandé la suppression définitive de votre compte TrustMove. Voici votre code de vérification à 6 chiffres :",
          ),
          otp('Code de vérification'),
          paragraph('Ce code expire dans {{expiration}} minutes.'),
          warning(
            "Pour votre sécurité, ne partagez jamais ce code avec qui que ce soit. Si vous n'avez pas demandé cette suppression, votre compte n'a pas été affecté et vous pouvez ignorer cet email.",
          ),
        ],
      },
      [EmailTemplateKey.ACCOUNT_DELETED]: {
        subject: 'Suppression de compte confirmée - TrustMove',
        blocks: [
          heading('Votre compte a été supprimé'),
          paragraph(
            'Votre compte TrustMove a été définitivement supprimé, comme vous l’avez demandé.',
          ),
          warning(
            "Vos données personnelles ont été supprimées ou anonymisées conformément à notre politique de confidentialité. Si vous n'avez pas demandé cette suppression, contactez immédiatement notre support.",
          ),
        ],
      },
      [EmailTemplateKey.PASSWORD_CHANGED]: {
        subject: 'Mot de passe modifié',
        blocks: [
          heading('Votre mot de passe a été modifié'),
          paragraph('Votre mot de passe a été modifié avec succès.'),
        ],
      },
      [EmailTemplateKey.EMAIL_CHANGE_VERIFICATION]: {
        subject: "Vérification du changement d'email - TrustMove",
        blocks: [
          heading('Vérifiez votre nouvelle adresse email'),
          paragraph('Votre code de vérification pour le nouvel email est :'),
          otp('Code de vérification'),
          paragraph('Ce code expire dans {{expiration}} minutes.'),
          warning(
            "Pour votre sécurité, ne partagez jamais ce code avec qui que ce soit. Si vous n'avez pas demandé ce changement, vous pouvez ignorer cet email.",
          ),
        ],
      },
      [EmailTemplateKey.EMAIL_CHANGED]: {
        subject: 'Email modifié - TrustMove',
        blocks: [
          heading('Votre adresse email a été modifiée'),
          paragraph('Votre adresse email a été modifiée avec succès.'),
        ],
      },
      [EmailTemplateKey.LOGIN_NOTIFICATION]: {
        subject: 'Nouvelle connexion à votre compte - TrustMove',
        blocks: [
          heading('Nouvelle connexion détectée'),
          paragraph(
            'Une nouvelle connexion à votre compte TrustMove a été détectée.',
          ),
          paragraph(
            'Si vous ne reconnaissez pas cette activité, sécurisez votre compte en modifiant votre mot de passe.',
          ),
        ],
      },
      [EmailTemplateKey.ACCOUNT_LOCKED]: {
        subject: 'Compte temporairement verrouillé - TrustMove',
        blocks: [
          heading('Votre compte est temporairement verrouillé'),
          paragraph(
            'Votre compte a été temporairement verrouillé suite à plusieurs tentatives de connexion échouées.',
          ),
          paragraph(
            'Il se déverrouillera automatiquement dans quelques minutes, ou vous pouvez réinitialiser votre mot de passe.',
          ),
        ],
      },
      [EmailTemplateKey.SECURITY_ALERT]: {
        subject: 'Alerte de sécurité - TrustMove',
        blocks: [
          heading('Alerte de sécurité'),
          paragraph('{{alertMessage}}'),
          paragraph(
            "Si vous n'avez pas effectué cette action, veuillez contacter le support immédiatement.",
          ),
        ],
      },
      [EmailTemplateKey.TRANSIT_REQUEST_CREATED]: {
        subject: 'Demande de transit créée - TrustMove',
        blocks: [
          heading('Demande créée'),
          paragraph('Votre demande de transit a été créée avec succès.'),
        ],
      },
      [EmailTemplateKey.DOCUMENTS_RECEIVED]: {
        subject: 'Documents reçus - TrustMove',
        blocks: [
          heading('Documents reçus'),
          paragraph(
            'Nous avons reçu vos documents. Notre équipe les examinera sous peu.',
          ),
        ],
      },
      [EmailTemplateKey.DOCUMENTS_REQUIRED]: {
        subject: 'Documents requis - TrustMove',
        blocks: [
          heading('Documents requis'),
          paragraph(
            'Veuillez télécharger les documents requis pour poursuivre.',
          ),
        ],
      },
      [EmailTemplateKey.NEW_OFFERS_RECEIVED]: {
        subject: 'Nouvelles offres reçues - TrustMove',
        blocks: [
          heading('Nouvelles offres'),
          paragraph('Vous avez reçu de nouvelles offres pour votre demande.'),
        ],
      },
      [EmailTemplateKey.OFFER_EXPIRING]: {
        subject: "Offre sur le point d'expirer - TrustMove",
        blocks: [
          heading("Offre sur le point d'expirer"),
          paragraph('Une offre pour votre demande expirera bientôt.'),
        ],
      },
      [EmailTemplateKey.OFFER_SELECTED]: {
        subject: 'Offre sélectionnée - TrustMove',
        blocks: [
          heading('Offre sélectionnée'),
          paragraph('Une offre a été sélectionnée pour votre demande.'),
        ],
      },
      [EmailTemplateKey.OFFER_CONFIRMATION]: {
        subject: "Confirmation d'offre - TrustMove",
        blocks: [
          heading('Offre confirmée'),
          paragraph('Une offre a été confirmée pour votre demande.'),
        ],
      },
      [EmailTemplateKey.DOSSIER_CREATED]: {
        subject: "Dossier d'exécution créé - TrustMove",
        blocks: [
          heading("Dossier d'exécution créé"),
          paragraph("Un dossier d'exécution a été créé pour votre demande."),
        ],
      },
      [EmailTemplateKey.PAYMENT_INITIATED]: {
        subject: 'Paiement initié - TrustMove',
        blocks: [
          heading('Paiement initié'),
          paragraph('Votre paiement a été initié.'),
        ],
      },
      [EmailTemplateKey.PAYMENT_SUCCESS]: {
        subject: 'Paiement confirmé - TrustMove',
        blocks: [
          heading('Paiement confirmé'),
          paragraph('Votre paiement a été confirmé.'),
        ],
      },
      [EmailTemplateKey.PAYMENT_FAILED]: {
        subject: 'Paiement échoué - TrustMove',
        blocks: [
          heading('Paiement échoué'),
          paragraph('Votre paiement a échoué. Veuillez réessayer.'),
        ],
      },
      [EmailTemplateKey.PAYMENT_REFUNDED]: {
        subject: 'Paiement remboursé - TrustMove',
        blocks: [
          heading('Paiement remboursé'),
          paragraph('Votre paiement a été remboursé.'),
        ],
      },
      [EmailTemplateKey.DOSSIER_STATUS_UPDATED]: {
        subject: 'Statut du transit mis à jour - TrustMove',
        blocks: [
          heading('Statut mis à jour'),
          paragraph('Le statut de votre transit a été mis à jour.'),
        ],
      },
      [EmailTemplateKey.DOSSIER_COMPLETED]: {
        subject: 'Transit terminé - TrustMove',
        blocks: [
          heading('Transit terminé'),
          paragraph('Votre transit a été complété avec succès.'),
        ],
      },
      [EmailTemplateKey.REQUEST_CANCELLED]: {
        subject: 'Demande annulée - TrustMove',
        blocks: [
          heading('Demande annulée'),
          paragraph('Votre demande a été annulée.'),
        ],
      },
      [EmailTemplateKey.PROVIDER_REGISTRATION_RECEIVED]: {
        subject: 'Inscription professionnelle reçue - TrustMove',
        blocks: [
          heading('Inscription reçue'),
          paragraph(
            "Merci de vous être inscrit en tant que professionnel. Votre demande est en cours d'examen.",
          ),
        ],
      },
      [EmailTemplateKey.EMAIL_VERIFICATION_REMINDER]: {
        subject: 'Rappel : Vérifiez votre email - TrustMove',
        blocks: [
          heading('Vérifiez votre email'),
          paragraph(
            'Veuillez vérifier votre adresse email pour compléter votre inscription.',
          ),
        ],
      },
      [EmailTemplateKey.PROVIDER_DOCUMENTS_SUBMITTED]: {
        subject: 'Documents soumis pour examen - TrustMove',
        blocks: [
          heading('Documents soumis'),
          paragraph('Vos documents professionnels ont été soumis pour examen.'),
        ],
      },
      [EmailTemplateKey.PROVIDER_APPROVED]: {
        subject: 'Compte approuvé - TrustMove',
        blocks: [
          heading('Compte approuvé'),
          paragraph(
            'Votre compte professionnel a été approuvé. Vous pouvez maintenant soumettre des offres.',
          ),
        ],
      },
      [EmailTemplateKey.PROVIDER_REJECTED]: {
        subject: 'Compte rejeté - TrustMove',
        blocks: [
          heading('Compte rejeté'),
          paragraph('Votre compte professionnel a été rejeté.'),
        ],
      },
      [EmailTemplateKey.PROVIDER_INFO_REQUESTED]: {
        subject: 'Informations supplémentaires requises - TrustMove',
        blocks: [
          heading('Informations supplémentaires requises'),
          paragraph(
            "Nous avons besoin d'informations supplémentaires pour traiter votre inscription.",
          ),
        ],
      },
      [EmailTemplateKey.NEW_MATCHING_REQUEST]: {
        subject: 'Nouvelle demande correspondante - TrustMove',
        blocks: [
          heading('Nouvelle demande'),
          paragraph('Une nouvelle demande correspond à vos services.'),
        ],
      },
      [EmailTemplateKey.NEW_REQUEST_OPPORTUNITY]: {
        subject: 'Nouvelle demande correspondant à vos services – TrustMove',
        noFooterLinks: true,
        blocks: [
          paragraph('Bonjour {{providerName}},'),
          heading('Nouvelle demande susceptible de vous intéresser'),
          paragraph(
            'TrustMove a identifié une nouvelle demande client susceptible de correspondre à vos services professionnels.',
          ),
          paragraph(
            'Un client recherche actuellement une prestation correspondant à certaines de vos activités déclarées. Voici un aperçu de cette demande :',
          ),
          fields([
            { label: 'Référence', value: '{{ref}}' },
            { label: 'Service demandé', value: '{{service}}' },
            { label: 'Origine', value: '{{origin}}' },
            { label: 'Destination', value: '{{destination}}' },
            { label: 'Marchandise', value: '{{goods}}' },
            { label: 'Poids', value: '{{weight}}' },
            { label: 'Volume', value: '{{volume}}' },
            {
              label: 'Date de chargement prévue',
              value: '{{loadingDate}}',
            },
            {
              label: 'Date de livraison prévue',
              value: '{{deliveryDate}}',
            },
          ]),
          paragraph('Pourquoi recevez-vous cette notification ?'),
          paragraph(
            'Cette demande a été identifiée sur la base de la compatibilité entre les services que vous proposez et les caractéristiques de la demande.',
          ),
          paragraph(
            "Si cette opportunité correspond à vos capacités et à votre activité, vous pouvez consulter les demandes disponibles directement depuis votre espace TrustMove.",
          ),
          note(
            "Cet email ne contient aucun lien. Ouvrez simplement TrustMove depuis votre application ou votre accès habituel.",
          ),
          paragraph('Cordialement,<br>L’équipe TrustMove Tunisia'),
        ],
      },
      [EmailTemplateKey.OFFER_SUBMITTED]: {
        subject: 'Offre soumise - TrustMove',
        blocks: [
          heading('Offre soumise'),
          paragraph('Votre offre a été soumise.'),
        ],
      },
      [EmailTemplateKey.OFFER_ACCEPTED]: {
        subject: 'Offre acceptée - TrustMove',
        blocks: [
          heading('Offre acceptée'),
          paragraph('Votre offre a été acceptée par le client.'),
        ],
      },
      [EmailTemplateKey.OFFER_NOT_SELECTED]: {
        subject: 'Offre non sélectionnée - TrustMove',
        blocks: [
          heading('Offre non sélectionnée'),
          paragraph("Votre offre n'a pas été sélectionnée."),
        ],
      },
      [EmailTemplateKey.OFFER_EXPIRED]: {
        subject: 'Offre expirée - TrustMove',
        blocks: [heading('Offre expirée'), paragraph('Votre offre a expiré.')],
      },
      [EmailTemplateKey.PAYMENT_STATUS_UPDATE]: {
        subject: 'Mise à jour du statut de paiement - TrustMove',
        blocks: [
          heading('Mise à jour du statut de paiement'),
          paragraph('Le statut de paiement a été mis à jour.'),
        ],
      },
      [EmailTemplateKey.NEW_PROVIDER_REVIEW]: {
        subject: 'Nouveau professionnel en attente de revue - TrustMove',
        blocks: [
          heading('Nouveau professionnel'),
          paragraph(
            "Un nouveau professionnel s'est inscrit et nécessite une revue.",
          ),
        ],
      },
      [EmailTemplateKey.PROVIDER_DOCUMENTS_SUBMITTED_ADMIN]: {
        subject: 'Documents professionnels soumis - TrustMove',
        blocks: [
          heading('Documents soumis pour examen admin'),
          paragraph('Un professionnel a soumis des documents pour examen.'),
        ],
      },
      [EmailTemplateKey.SUSPICIOUS_AUTH_ACTIVITY]: {
        subject: "Activité d'authentification suspecte - TrustMove",
        blocks: [
          heading("Activité d'authentification suspecte"),
          paragraph(
            "Une activité d'authentification inhabituelle a été détectée.",
          ),
        ],
      },
      [EmailTemplateKey.CRITICAL_PAYMENT_FAILURE]: {
        subject: 'Échec critique de paiement - TrustMove',
        blocks: [
          heading('Échec critique de paiement'),
          paragraph('Un paiement a échoué de manière critique.'),
        ],
      },
      [EmailTemplateKey.EMAIL_DELIVERY_FAILURE]: {
        subject: "Échec de livraison d'email - TrustMove",
        blocks: [
          heading("Échec de livraison d'email"),
          paragraph("Échec de livraison d'un email."),
        ],
      },
    },
    ar: {
      [EmailTemplateKey.WELCOME]: {
        subject: 'مرحباً بك في TrustMove',
        blocks: [
          heading('مرحباً بك في TrustMove'),
          paragraph('تم إنشاء حسابك في TrustMove بنجاح. يسعدنا انضمامك إلينا.'),
        ],
      },
      [EmailTemplateKey.EMAIL_VERIFICATION_OTP]: {
        subject: 'رمز التحقق الخاص بك - TrustMove',
        blocks: [
          heading('تحقق من عنوان بريدك الإلكتروني'),
          paragraph(
            'شكراً لتسجيلك. إليك رمز التحقق المكون من 6 أرقام لتأكيد عنوان بريدك الإلكتروني:',
          ),
          otp('رمز التحقق'),
          paragraph('تنتهي صلاحية هذا الرمز خلال {{expiration}} دقيقة.'),
          warning(
            'لحمايتك، لا تشارك هذا الرمز مع أي شخص. إذا لم تطلب هذا الرمز، يمكنك تجاهل هذا البريد بأمان.',
          ),
        ],
      },
      [EmailTemplateKey.EMAIL_VERIFICATION_LINK]: {
        subject: 'تحقق من عنوان بريدك الإلكتروني - TrustMove',
        blocks: [
          heading('تحقق من عنوان بريدك الإلكتروني'),
          paragraph(
            'شكراً لتسجيلك. أكّد عنوان بريدك الإلكتروني بالنقر على الزر أدناه:',
          ),
          button('تحقق من بريدي الإلكتروني', '{{verificationUrl}}'),
          note('تنتهي صلاحية هذا الرابط خلال {{expirationHours}} ساعة.'),
          warning(
            'إذا لم تنشئ حساباً في TrustMove، يمكنك تجاهل هذا البريد. لا تشارك هذا الرابط مع الآخرين.',
          ),
        ],
      },
      [EmailTemplateKey.PASSWORD_RESET_LINK]: {
        subject: 'إعادة تعيين كلمة المرور - TrustMove',
        blocks: [
          heading('إعادة تعيين كلمة المرور'),
          paragraph(
            'تلقينا طلباً لإعادة تعيين كلمة المرور لحسابك. انقر على الزر أدناه لاختيار كلمة مرور جديدة:',
          ),
          button('إعادة تعيين كلمة المرور', '{{resetUrl}}'),
          note('تنتهي صلاحية هذا الرابط خلال {{expirationMinutes}} دقيقة.'),
          warning(
            'إذا لم تطلب إعادة التعيين، يمكنك تجاهل هذا البريد. ستبقى كلمة مرورك الحالية دون تغيير.',
          ),
        ],
      },
      [EmailTemplateKey.EMAIL_VERIFICATION_SUCCESS]: {
        subject: 'تم التحقق من البريد الإلكتروني - TrustMove',
        blocks: [
          heading('تم التحقق من بريدك الإلكتروني'),
          paragraph(
            'تم التحقق من عنوان بريدك الإلكتروني بنجاح. يمكنك الآن الاستمتاع بجميع ميزات TrustMove.',
          ),
        ],
      },
      [EmailTemplateKey.RESEND_VERIFICATION_OTP]: {
        subject: 'رمز تحقق جديد - TrustMove',
        blocks: [
          heading('رمز التحقق الجديد الخاص بك'),
          paragraph(
            'إليك رمز التحقق الجديد المكون من 6 أرقام. الرمز السابق لم يعد صالحاً.',
          ),
          otp('رمز التحقق'),
          paragraph('تنتهي صلاحية هذا الرمز خلال {{expiration}} دقيقة.'),
          warning(
            'لحمايتك، لا تشارك هذا الرمز مع أي شخص. إذا لم تطلب هذا الرمز، يمكنك تجاهل هذا البريد بأمان.',
          ),
        ],
      },
      [EmailTemplateKey.PASSWORD_RESET_OTP]: {
        subject: 'إعادة تعيين كلمة المرور TrustMove',
        blocks: [
          heading('إعادة تعيين كلمة المرور'),
          paragraph(
            'لقد طلبت إعادة تعيين كلمة المرور. إليك رمز التحقق المكون من 6 أرقام:',
          ),
          otp('رمز التحقق'),
          paragraph('تنتهي صلاحية هذا الرمز خلال {{expiration}} دقيقة.'),
          warning(
            'لحمايتك، لا تشارك هذا الرمز مع أي شخص. إذا لم تطلب إعادة التعيين، يمكنك تجاهل هذا البريد بأمان.',
          ),
        ],
      },
      [EmailTemplateKey.PASSWORD_CHANGE_OTP]: {
        subject: 'تغيير كلمة المرور TrustMove',
        blocks: [
          heading('تغيير كلمة المرور'),
          paragraph(
            'لقد طلبت تغيير كلمة المرور الخاصة بك. إليك رمز التحقق المكون من 6 أرقام:',
          ),
          otp('رمز التحقق'),
          paragraph('تنتهي صلاحية هذا الرمز خلال {{expiration}} دقيقة.'),
          warning(
            'لحمايتك، لا تشارك هذا الرمز مع أي شخص. إذا لم تطلب هذا التغيير، فإن كلمة المرور الخاصة بك لم تتغير ويمكنك تجاهل هذا البريد بأمان.',
          ),
        ],
      },
      [EmailTemplateKey.ACCOUNT_DELETION_OTP]: {
        subject: 'التحقق من حذف الحساب TrustMove',
        blocks: [
          heading('تأكيد حذف حسابك'),
          paragraph(
            'لقد طلبت حذف حساب TrustMove الخاص بك نهائيًا. إليك رمز التحقق المكون من 6 أرقام:',
          ),
          otp('رمز التحقق'),
          paragraph('تنتهي صلاحية هذا الرمز خلال {{expiration}} دقيقة.'),
          warning(
            'لحمايتك، لا تشارك هذا الرمز مع أي شخص. إذا لم تطلب هذا الحذف، فإن حسابك لم يتأثر ويمكنك تجاهل هذا البريد.',
          ),
        ],
      },
      [EmailTemplateKey.ACCOUNT_DELETED]: {
        subject: 'تم تأكيد حذف الحساب - TrustMove',
        blocks: [
          heading('تم حذف حسابك'),
          paragraph('تم حذف حساب TrustMove الخاص بك نهائيًا كما طلبت.'),
          warning(
            'تم حذف بياناتك الشخصية أو إخفاء هويتها وفقًا لسياسة الخصوصية الخاصة بنا. إذا لم تطلب هذا الحذف، تواصل فورًا مع الدعم.',
          ),
        ],
      },
      [EmailTemplateKey.PASSWORD_CHANGED]: {
        subject: 'تم تغيير كلمة المرور',
        blocks: [
          heading('تم تغيير كلمة المرور'),
          paragraph('تم تغيير كلمة المرور الخاصة بك بنجاح.'),
        ],
      },
      [EmailTemplateKey.EMAIL_CHANGE_VERIFICATION]: {
        subject: 'التحقق من تغيير البريد الإلكتروني - TrustMove',
        blocks: [
          heading('التحقق من تغيير البريد الإلكتروني'),
          paragraph('رمز التحقق لبريدك الإلكتروني الجديد هو:'),
          otp('رمز التحقق'),
          paragraph('تنتهي صلاحية هذا الرمز خلال {{expiration}} دقيقة.'),
          warning(
            'لحمايتك، لا تشارك هذا الرمز مع أي شخص. إذا لم تطلب هذا التغيير، يمكنك تجاهل هذا البريد بأمان.',
          ),
        ],
      },
      [EmailTemplateKey.EMAIL_CHANGED]: {
        subject: 'تم تحديث البريد الإلكتروني - TrustMove',
        blocks: [
          heading('تم تحديث البريد الإلكتروني'),
          paragraph('تم تحديث عنوان بريدك الإلكتروني بنجاح.'),
        ],
      },
      [EmailTemplateKey.LOGIN_NOTIFICATION]: {
        subject: 'تسجيل دخول جديد - TrustMove',
        blocks: [
          heading('تنبيه تسجيل دخول جديد'),
          paragraph('تم اكتشاف تسجيل دخول جديد لحسابك في TrustMove.'),
          paragraph(
            'إذا لم تكن أنت من قام بتسجيل الدخول، يرجى تأمين حسابك عن طريق تغيير كلمة المرور.',
          ),
        ],
      },
      [EmailTemplateKey.ACCOUNT_LOCKED]: {
        subject: 'تم قفل الحساب - TrustMove',
        blocks: [
          heading('تم قفل الحساب مؤقتاً'),
          paragraph(
            'تم قفل حسابك مؤقتاً بسبب محاولات تسجيل دخول فاشلة متعددة.',
          ),
          paragraph(
            'سيتم فتح القفل تلقائياً خلال بضع دقائق، أو يمكنك إعادة تعيين كلمة المرور.',
          ),
        ],
      },
      [EmailTemplateKey.SECURITY_ALERT]: {
        subject: 'تنبيه أمني - TrustMove',
        blocks: [
          heading('تنبيه أمني'),
          paragraph('{{alertMessage}}'),
          paragraph('إذا لم تقم بهذا الإجراء، يرجى الاتصال بالدعم فوراً.'),
        ],
      },
      [EmailTemplateKey.TRANSIT_REQUEST_CREATED]: {
        subject: 'تم إنشاء طلب العبور - TrustMove',
        blocks: [
          heading('تم إنشاء الطلب'),
          paragraph('تم إنشاء طلب العبور الخاص بك بنجاح.'),
        ],
      },
      [EmailTemplateKey.DOCUMENTS_RECEIVED]: {
        subject: 'تم استلام المستندات - TrustMove',
        blocks: [
          heading('تم استلام المستندات'),
          paragraph('تم استلام مستنداتك. سيقوم فريقنا بمراجعتها قريباً.'),
        ],
      },
      [EmailTemplateKey.DOCUMENTS_REQUIRED]: {
        subject: 'مستندات مطلوبة - TrustMove',
        blocks: [
          heading('مستندات مطلوبة'),
          paragraph('يرجى رفع المستندات المطلوبة للمتابعة.'),
        ],
      },
      [EmailTemplateKey.NEW_OFFERS_RECEIVED]: {
        subject: 'عروض جديدة مستلمة - TrustMove',
        blocks: [
          heading('عروض جديدة'),
          paragraph('لقد تلقيت عروضاً جديدة لطلبك.'),
        ],
      },
      [EmailTemplateKey.OFFER_EXPIRING]: {
        subject: 'العرض على وشك الانتهاء - TrustMove',
        blocks: [
          heading('العرض سينتهي قريباً'),
          paragraph('عرض لطلبك سينتهي قريباً.'),
        ],
      },
      [EmailTemplateKey.OFFER_SELECTED]: {
        subject: 'تم اختيار العرض - TrustMove',
        blocks: [heading('تم اختيار العرض'), paragraph('تم اختيار عرض لطلبك.')],
      },
      [EmailTemplateKey.OFFER_CONFIRMATION]: {
        subject: 'تأكيد العرض - TrustMove',
        blocks: [heading('تأكيد العرض'), paragraph('تم تأكيد عرض لطلبك.')],
      },
      [EmailTemplateKey.DOSSIER_CREATED]: {
        subject: 'تم إنشاء ملف التنفيذ - TrustMove',
        blocks: [
          heading('تم إنشاء ملف التنفيذ'),
          paragraph('تم إنشاء ملف تنفيذ لطلبك.'),
        ],
      },
      [EmailTemplateKey.PAYMENT_INITIATED]: {
        subject: 'تم بدء الدفع - TrustMove',
        blocks: [heading('تم بدء الدفع'), paragraph('تم بدء دفعتك.')],
      },
      [EmailTemplateKey.PAYMENT_SUCCESS]: {
        subject: 'تم تأكيد الدفع - TrustMove',
        blocks: [heading('تم تأكيد الدفع'), paragraph('تم تأكيد دفعتك.')],
      },
      [EmailTemplateKey.PAYMENT_FAILED]: {
        subject: 'فشل الدفع - TrustMove',
        blocks: [
          heading('فشل الدفع'),
          paragraph('فشل الدفع الخاص بك. يرجى المحاولة مرة أخرى.'),
        ],
      },
      [EmailTemplateKey.PAYMENT_REFUNDED]: {
        subject: 'تم استرداد الدفع - TrustMove',
        blocks: [heading('تم استرداد الدفع'), paragraph('تم استرداد دفعتك.')],
      },
      [EmailTemplateKey.DOSSIER_STATUS_UPDATED]: {
        subject: 'تحديث حالة العبور - TrustMove',
        blocks: [
          heading('تحديث الحالة'),
          paragraph('تم تحديث حالة العبور الخاص بك.'),
        ],
      },
      [EmailTemplateKey.DOSSIER_COMPLETED]: {
        subject: 'اكتمل العبور - TrustMove',
        blocks: [heading('اكتمل العبور'), paragraph('اكتمل عبوركم بنجاح.')],
      },
      [EmailTemplateKey.REQUEST_CANCELLED]: {
        subject: 'تم إلغاء الطلب - TrustMove',
        blocks: [heading('تم إلغاء الطلب'), paragraph('تم إلغاء طلبك.')],
      },
      [EmailTemplateKey.PROVIDER_REGISTRATION_RECEIVED]: {
        subject: 'تم استلام التسجيل المهني - TrustMove',
        blocks: [
          heading('تم استلام التسجيل'),
          paragraph('شكراً لتسجيلك كمحترف. طلبك قيد المراجعة.'),
        ],
      },
      [EmailTemplateKey.EMAIL_VERIFICATION_REMINDER]: {
        subject: 'تذكير: تحقق من بريدك الإلكتروني - TrustMove',
        blocks: [
          heading('تحقق من بريدك الإلكتروني'),
          paragraph('يرجى التحقق من عنوان بريدك الإلكتروني لإكمال التسجيل.'),
        ],
      },
      [EmailTemplateKey.PROVIDER_DOCUMENTS_SUBMITTED]: {
        subject: 'تم تقديم المستندات للمراجعة - TrustMove',
        blocks: [
          heading('تم تقديم المستندات'),
          paragraph('تم تقديم مستنداتك المهنية للمراجعة.'),
        ],
      },
      [EmailTemplateKey.PROVIDER_APPROVED]: {
        subject: 'تمت الموافقة على الحساب - TrustMove',
        blocks: [
          heading('تمت الموافقة'),
          paragraph('تمت الموافقة على حسابك المهني. يمكنك الآن تقديم العروض.'),
        ],
      },
      [EmailTemplateKey.PROVIDER_REJECTED]: {
        subject: 'تم رفض الحساب - TrustMove',
        blocks: [heading('تم الرفض'), paragraph('تم رفض حسابك المهني.')],
      },
      [EmailTemplateKey.PROVIDER_INFO_REQUESTED]: {
        subject: 'معلومات إضافية مطلوبة - TrustMove',
        blocks: [
          heading('معلومات إضافية مطلوبة'),
          paragraph('نحتاج لمعلومات إضافية لمعالجة تسجيلك المهني.'),
        ],
      },
      [EmailTemplateKey.NEW_MATCHING_REQUEST]: {
        subject: 'طلب مطابق جديد - TrustMove',
        blocks: [heading('طلب جديد'), paragraph('يوجد طلب جديد يطابق خدماتك.')],
      },
      [EmailTemplateKey.NEW_REQUEST_OPPORTUNITY]: {
        subject: 'طلب جديد قد يناسب خدماتكم – TrustMove',
        noFooterLinks: true,
        blocks: [
          paragraph('مرحبًا {{providerName}}،'),
          heading('طلب جديد قد يثير اهتمامكم'),
          paragraph(
            'رصدت منصة TrustMove طلبًا جديدًا من أحد العملاء قد يتناسب مع الخدمات التي تقدمونها.',
          ),
          paragraph(
            'هناك عميل يبحث حاليًا عن خدمة تتوافق مع بعض أنشطتكم المسجلة. إليكم ملخص الطلب:',
          ),
          fields([
            { label: 'مرجع الطلب', value: '{{ref}}' },
            { label: 'الخدمة المطلوبة', value: '{{service}}' },
            { label: 'نقطة الانطلاق', value: '{{origin}}' },
            { label: 'الوجهة', value: '{{destination}}' },
            { label: 'وصف البضاعة', value: '{{goods}}' },
            { label: 'الوزن', value: '{{weight}}' },
            { label: 'الحجم', value: '{{volume}}' },
            { label: 'تاريخ الشحن المتوقع', value: '{{loadingDate}}' },
            { label: 'تاريخ التسليم المتوقع', value: '{{deliveryDate}}' },
          ]),
          paragraph('لماذا وصلكم هذا الإشعار؟'),
          paragraph(
            'تم تحديد هذا الطلب بناءً على مدى توافق الخدمة المطلوبة مع الخدمات التي تقدمونها، بالإضافة إلى معلومات أخرى متاحة عن الطلب ونطاق نشاطكم عند توفرها.',
          ),
          paragraph(
            'إذا كان هذا الطلب مناسبًا لنشاطكم وإمكانياتكم، يمكنكم الاطلاع على الطلبات المتاحة مباشرةً من منصة TrustMove.',
          ),
          note(
            'لا يتضمن هذا البريد أي رابط. يمكنكم فتح تطبيق TrustMove أو الدخول إلى المنصة بالطريقة المعتادة.',
          ),
          paragraph('مع تحيات،<br>فريق TrustMove Tunisia'),
        ],
      },
      [EmailTemplateKey.OFFER_SUBMITTED]: {
        subject: 'تم تقديم العرض - TrustMove',
        blocks: [heading('تم تقديم العرض'), paragraph('تم تقديم عرضك.')],
      },
      [EmailTemplateKey.OFFER_ACCEPTED]: {
        subject: 'تم قبول العرض - TrustMove',
        blocks: [
          heading('تم قبول العرض'),
          paragraph('تم قبول عرضك من قبل العميل.'),
        ],
      },
      [EmailTemplateKey.OFFER_NOT_SELECTED]: {
        subject: 'لم يتم اختيار العرض - TrustMove',
        blocks: [heading('لم يتم الاختيار'), paragraph('لم يتم اختيار عرضك.')],
      },
      [EmailTemplateKey.OFFER_EXPIRED]: {
        subject: 'انتهت صلاحية العرض - TrustMove',
        blocks: [heading('انتهت الصلاحية'), paragraph('انتهت صلاحية عرضك.')],
      },
      [EmailTemplateKey.PAYMENT_STATUS_UPDATE]: {
        subject: 'تحديث حالة الدفع - TrustMove',
        blocks: [
          heading('تحديث حالة الدفع'),
          paragraph('تم تحديث حالة الدفع.'),
        ],
      },
      [EmailTemplateKey.NEW_PROVIDER_REVIEW]: {
        subject: 'محترف جديد في انتظار المراجعة - TrustMove',
        blocks: [
          heading('تسجيل محترف جديد'),
          paragraph('محترف جديد قام بالتسجيل ويحتاج للمراجعة.'),
        ],
      },
      [EmailTemplateKey.PROVIDER_DOCUMENTS_SUBMITTED_ADMIN]: {
        subject: 'مستندات مهنية مقدمة للمراجعة - TrustMove',
        blocks: [
          heading('مستندات للمراجعة'),
          paragraph('محترف قدم مستندات للمراجعة.'),
        ],
      },
      [EmailTemplateKey.SUSPICIOUS_AUTH_ACTIVITY]: {
        subject: 'نشاط مصادقة مشبوه - TrustMove',
        blocks: [
          heading('نشاط مشبوه'),
          paragraph('تم اكتشاف نشاط مصادقة غير عادي.'),
        ],
      },
      [EmailTemplateKey.CRITICAL_PAYMENT_FAILURE]: {
        subject: 'فشل حرج في الدفع - TrustMove',
        blocks: [heading('فشل حرج في الدفع'), paragraph('فشل دفع بشكل حرج.')],
      },
      [EmailTemplateKey.EMAIL_DELIVERY_FAILURE]: {
        subject: 'فشل تسليم البريد الإلكتروني - TrustMove',
        blocks: [heading('فشل التسليم'), paragraph('فشل تسليم بريد إلكتروني.')],
      },
    },
    en: {
      [EmailTemplateKey.WELCOME]: {
        subject: 'Welcome to TrustMove',
        blocks: [
          heading('Welcome to TrustMove'),
          paragraph(
            'Welcome to TrustMove. Your account has been created successfully. We are delighted to have you with us.',
          ),
        ],
      },
      [EmailTemplateKey.EMAIL_VERIFICATION_OTP]: {
        subject: 'Your TrustMove verification code',
        blocks: [
          heading('Verify your email address'),
          paragraph(
            'Thank you for signing up. Here is your 6-digit verification code to confirm your email address:',
          ),
          otp('Verification code'),
          paragraph('This code expires in {{expiration}} minutes.'),
          warning(
            'For your security, never share this code with anyone. If you did not request this code, you can safely ignore this email.',
          ),
        ],
      },
      [EmailTemplateKey.EMAIL_VERIFICATION_LINK]: {
        subject: 'Verify your email address - TrustMove',
        blocks: [
          heading('Verify your email address'),
          paragraph(
            'Thank you for signing up. Confirm your email address by clicking the button below:',
          ),
          button('Verify my email address', '{{verificationUrl}}'),
          note('This link expires in {{expirationHours}} hours.'),
          warning(
            'If you did not create a TrustMove account, you can safely ignore this email. Do not share this link with anyone.',
          ),
        ],
      },
      [EmailTemplateKey.PASSWORD_RESET_LINK]: {
        subject: 'Reset your password - TrustMove',
        blocks: [
          heading('Reset your password'),
          paragraph(
            'We received a request to reset the password for your account. Click the button below to choose a new password:',
          ),
          button('Reset my password', '{{resetUrl}}'),
          note('This link expires in {{expirationMinutes}} minutes.'),
          warning(
            'If you did not request this reset, you can safely ignore this email. Your current password will remain unchanged.',
          ),
        ],
      },
      [EmailTemplateKey.EMAIL_VERIFICATION_SUCCESS]: {
        subject: 'Email verified successfully - TrustMove',
        blocks: [
          heading('Your email is verified'),
          paragraph(
            'Your email address has been successfully verified. You can now enjoy all TrustMove features.',
          ),
        ],
      },
      [EmailTemplateKey.RESEND_VERIFICATION_OTP]: {
        subject: 'New verification code - TrustMove',
        blocks: [
          heading('Your new verification code'),
          paragraph(
            'Here is your new 6-digit verification code. The previous code is no longer valid.',
          ),
          otp('Verification code'),
          paragraph('This code expires in {{expiration}} minutes.'),
          warning(
            'For your security, never share this code with anyone. If you did not request this code, you can safely ignore this email.',
          ),
        ],
      },
      [EmailTemplateKey.PASSWORD_RESET_OTP]: {
        subject: 'TrustMove Password Reset',
        blocks: [
          heading('Reset your password'),
          paragraph(
            'You requested a password reset. Here is your 6-digit verification code:',
          ),
          otp('Verification code'),
          paragraph('This code expires in {{expiration}} minutes.'),
          warning(
            'For your security, never share this code with anyone. If you did not request this reset, you can safely ignore this email.',
          ),
        ],
      },
      [EmailTemplateKey.PASSWORD_CHANGE_OTP]: {
        subject: 'TrustMove Password Change',
        blocks: [
          heading('Change your password'),
          paragraph(
            'You requested a password change. Here is your 6-digit verification code:',
          ),
          otp('Verification code'),
          paragraph('This code expires in {{expiration}} minutes.'),
          warning(
            'For your security, never share this code with anyone. If you did not request this change, your password was not modified and you can safely ignore this email.',
          ),
        ],
      },
      [EmailTemplateKey.ACCOUNT_DELETION_OTP]: {
        subject: 'TrustMove Account Deletion Verification',
        blocks: [
          heading('Confirm your account deletion'),
          paragraph(
            'You requested permanent deletion of your TrustMove account. Here is your 6-digit verification code:',
          ),
          otp('Verification code'),
          paragraph('This code expires in {{expiration}} minutes.'),
          warning(
            'For your security, never share this code with anyone. If you did not request this deletion, your account is unaffected and you can safely ignore this email.',
          ),
        ],
      },
      [EmailTemplateKey.ACCOUNT_DELETED]: {
        subject: 'Account deletion confirmed - TrustMove',
        blocks: [
          heading('Your account has been deleted'),
          paragraph(
            'Your TrustMove account has been permanently deleted, as you requested.',
          ),
          warning(
            'Your personal data has been deleted or anonymized in accordance with our privacy policy. If you did not request this deletion, please contact our support immediately.',
          ),
        ],
      },
      [EmailTemplateKey.PASSWORD_CHANGED]: {
        subject: 'Password Changed',
        blocks: [
          heading('Your password has been changed'),
          paragraph('Your password has been changed successfully.'),
        ],
      },
      [EmailTemplateKey.EMAIL_CHANGE_VERIFICATION]: {
        subject: 'Verify New Email Address - TrustMove',
        blocks: [
          heading('Verify your new email address'),
          paragraph('Your verification code for the new email address is:'),
          otp('Verification code'),
          paragraph('This code expires in {{expiration}} minutes.'),
          warning(
            'For your security, never share this code with anyone. If you did not request this change, you can safely ignore this email.',
          ),
        ],
      },
      [EmailTemplateKey.EMAIL_CHANGED]: {
        subject: 'Email Address Updated - TrustMove',
        blocks: [
          heading('Your email address has been updated'),
          paragraph('Your email address has been successfully updated.'),
        ],
      },
      [EmailTemplateKey.LOGIN_NOTIFICATION]: {
        subject: 'New Login Detected - TrustMove',
        blocks: [
          heading('New login detected'),
          paragraph('A new login to your TrustMove account has been detected.'),
          paragraph(
            "If this wasn't you, secure your account by changing your password.",
          ),
        ],
      },
      [EmailTemplateKey.ACCOUNT_LOCKED]: {
        subject: 'Account Temporarily Locked - TrustMove',
        blocks: [
          heading('Your account is temporarily locked'),
          paragraph(
            'Your account has been temporarily locked due to multiple failed login attempts.',
          ),
          paragraph(
            'It will unlock automatically in a few minutes, or you can reset your password.',
          ),
        ],
      },
      [EmailTemplateKey.SECURITY_ALERT]: {
        subject: 'Security Alert - TrustMove',
        blocks: [
          heading('Security alert'),
          paragraph('{{alertMessage}}'),
          paragraph(
            'If you did not perform this action, please contact support immediately.',
          ),
        ],
      },
      [EmailTemplateKey.TRANSIT_REQUEST_CREATED]: {
        subject: 'Transit Request Created - TrustMove',
        blocks: [
          heading('Request created'),
          paragraph('Your transit request has been created successfully.'),
        ],
      },
      [EmailTemplateKey.DOCUMENTS_RECEIVED]: {
        subject: 'Documents Received - TrustMove',
        blocks: [
          heading('Documents received'),
          paragraph(
            'We have received your documents. Our team will review them shortly.',
          ),
        ],
      },
      [EmailTemplateKey.DOCUMENTS_REQUIRED]: {
        subject: 'Documents Required - TrustMove',
        blocks: [
          heading('Documents required'),
          paragraph('Please upload the required documents to proceed.'),
        ],
      },
      [EmailTemplateKey.NEW_OFFERS_RECEIVED]: {
        subject: 'New Offers Received - TrustMove',
        blocks: [
          heading('New offers'),
          paragraph('You have received new offers for your request.'),
        ],
      },
      [EmailTemplateKey.OFFER_EXPIRING]: {
        subject: 'Offer Expiring Soon - TrustMove',
        blocks: [
          heading('Offer expiring soon'),
          paragraph('An offer for your request will expire soon.'),
        ],
      },
      [EmailTemplateKey.OFFER_SELECTED]: {
        subject: 'Offer Selected - TrustMove',
        blocks: [
          heading('Offer selected'),
          paragraph('An offer has been selected for your request.'),
        ],
      },
      [EmailTemplateKey.OFFER_CONFIRMATION]: {
        subject: 'Offer Confirmation - TrustMove',
        blocks: [
          heading('Offer confirmed'),
          paragraph('An offer has been confirmed for your request.'),
        ],
      },
      [EmailTemplateKey.DOSSIER_CREATED]: {
        subject: 'Execution Dossier Created - TrustMove',
        blocks: [
          heading('Execution dossier created'),
          paragraph('An execution dossier has been created for your request.'),
        ],
      },
      [EmailTemplateKey.PAYMENT_INITIATED]: {
        subject: 'Payment Initiated - TrustMove',
        blocks: [
          heading('Payment initiated'),
          paragraph('Your payment has been initiated.'),
        ],
      },
      [EmailTemplateKey.PAYMENT_SUCCESS]: {
        subject: 'Payment Confirmed - TrustMove',
        blocks: [
          heading('Payment confirmed'),
          paragraph('Your payment has been confirmed.'),
        ],
      },
      [EmailTemplateKey.PAYMENT_FAILED]: {
        subject: 'Payment Failed - TrustMove',
        blocks: [
          heading('Payment failed'),
          paragraph('Your payment failed. Please try again.'),
        ],
      },
      [EmailTemplateKey.PAYMENT_REFUNDED]: {
        subject: 'Payment Refunded - TrustMove',
        blocks: [
          heading('Payment refunded'),
          paragraph('Your payment has been refunded.'),
        ],
      },
      [EmailTemplateKey.DOSSIER_STATUS_UPDATED]: {
        subject: 'Transit Status Updated - TrustMove',
        blocks: [
          heading('Status updated'),
          paragraph('The status of your transit has been updated.'),
        ],
      },
      [EmailTemplateKey.DOSSIER_COMPLETED]: {
        subject: 'Transit Completed - TrustMove',
        blocks: [
          heading('Transit completed'),
          paragraph('Your transit has been completed successfully.'),
        ],
      },
      [EmailTemplateKey.REQUEST_CANCELLED]: {
        subject: 'Request Cancelled - TrustMove',
        blocks: [
          heading('Request cancelled'),
          paragraph('Your request has been cancelled.'),
        ],
      },
      [EmailTemplateKey.PROVIDER_REGISTRATION_RECEIVED]: {
        subject: 'Professional Registration Received - TrustMove',
        blocks: [
          heading('Registration received'),
          paragraph(
            'Thank you for registering as a professional. Your application is under review.',
          ),
        ],
      },
      [EmailTemplateKey.EMAIL_VERIFICATION_REMINDER]: {
        subject: 'Reminder: Verify Your Email - TrustMove',
        blocks: [
          heading('Verify your email'),
          paragraph(
            'Please verify your email address to complete your registration.',
          ),
        ],
      },
      [EmailTemplateKey.PROVIDER_DOCUMENTS_SUBMITTED]: {
        subject: 'Documents Submitted for Review - TrustMove',
        blocks: [
          heading('Documents submitted'),
          paragraph(
            'Your professional documents have been submitted for review.',
          ),
        ],
      },
      [EmailTemplateKey.PROVIDER_APPROVED]: {
        subject: 'Account Approved - TrustMove',
        blocks: [
          heading('Account approved'),
          paragraph(
            'Your professional account has been approved. You can now submit offers.',
          ),
        ],
      },
      [EmailTemplateKey.PROVIDER_REJECTED]: {
        subject: 'Account Rejected - TrustMove',
        blocks: [
          heading('Account rejected'),
          paragraph('Your professional account has been rejected.'),
        ],
      },
      [EmailTemplateKey.PROVIDER_INFO_REQUESTED]: {
        subject: 'Additional Information Required - TrustMove',
        blocks: [
          heading('Additional information required'),
          paragraph(
            'We need additional information to process your professional registration.',
          ),
        ],
      },
      [EmailTemplateKey.NEW_MATCHING_REQUEST]: {
        subject: 'New Matching Request - TrustMove',
        blocks: [
          heading('New request'),
          paragraph('A new request matches your services.'),
        ],
      },
      [EmailTemplateKey.NEW_REQUEST_OPPORTUNITY]: {
        subject: 'A New Request Matching Your Services – TrustMove',
        noFooterLinks: true,
        blocks: [
          paragraph('Hello {{providerName}},'),
          heading('A new request that may interest you'),
          paragraph(
            'TrustMove has identified a new client request that may be relevant to your professional services.',
          ),
          paragraph(
            'A client is currently looking for a service that may correspond to some of your registered business activities. Here is a summary of the request:',
          ),
          fields([
            { label: 'Reference', value: '{{ref}}' },
            { label: 'Requested Service', value: '{{service}}' },
            { label: 'Origin', value: '{{origin}}' },
            { label: 'Destination', value: '{{destination}}' },
            { label: 'Goods', value: '{{goods}}' },
            { label: 'Weight', value: '{{weight}}' },
            { label: 'Volume', value: '{{volume}}' },
            { label: 'Expected Loading Date', value: '{{loadingDate}}' },
            { label: 'Expected Delivery Date', value: '{{deliveryDate}}' },
          ]),
          paragraph('Why are you receiving this email?'),
          paragraph(
            'This request was identified based on compatibility between the requested service and your registered business services, along with other request details when available.',
          ),
          paragraph(
            'If this opportunity matches your operational capabilities, you can review available requests directly through TrustMove.',
          ),
          note(
            'This email contains no links. Simply open the TrustMove application or access the platform using your usual method.',
          ),
          paragraph('Kind regards,<br>TrustMove Tunisia Team'),
        ],
      },
      [EmailTemplateKey.OFFER_SUBMITTED]: {
        subject: 'Offer Submitted - TrustMove',
        blocks: [
          heading('Offer submitted'),
          paragraph('Your offer has been submitted.'),
        ],
      },
      [EmailTemplateKey.OFFER_ACCEPTED]: {
        subject: 'Offer Accepted - TrustMove',
        blocks: [
          heading('Offer accepted'),
          paragraph('Your offer has been accepted by the client.'),
        ],
      },
      [EmailTemplateKey.OFFER_NOT_SELECTED]: {
        subject: 'Offer Not Selected - TrustMove',
        blocks: [
          heading('Offer not selected'),
          paragraph('Your offer was not selected.'),
        ],
      },
      [EmailTemplateKey.OFFER_EXPIRED]: {
        subject: 'Offer Expired - TrustMove',
        blocks: [
          heading('Offer expired'),
          paragraph('Your offer has expired.'),
        ],
      },
      [EmailTemplateKey.PAYMENT_STATUS_UPDATE]: {
        subject: 'Payment Status Update - TrustMove',
        blocks: [
          heading('Payment status update'),
          paragraph('The payment status has been updated.'),
        ],
      },
      [EmailTemplateKey.NEW_PROVIDER_REVIEW]: {
        subject: 'New Professional Awaiting Review - TrustMove',
        blocks: [
          heading('New professional registration'),
          paragraph('A new professional has registered and requires review.'),
        ],
      },
      [EmailTemplateKey.PROVIDER_DOCUMENTS_SUBMITTED_ADMIN]: {
        subject: 'Professional Documents Submitted - TrustMove',
        blocks: [
          heading('Documents submitted for admin review'),
          paragraph('A professional has submitted documents for review.'),
        ],
      },
      [EmailTemplateKey.SUSPICIOUS_AUTH_ACTIVITY]: {
        subject: 'Suspicious Authentication Activity - TrustMove',
        blocks: [
          heading('Suspicious activity detected'),
          paragraph('Unusual authentication activity has been detected.'),
        ],
      },
      [EmailTemplateKey.CRITICAL_PAYMENT_FAILURE]: {
        subject: 'Critical Payment Failure - TrustMove',
        blocks: [
          heading('Critical payment failure'),
          paragraph('A payment has failed critically.'),
        ],
      },
      [EmailTemplateKey.EMAIL_DELIVERY_FAILURE]: {
        subject: 'Email Delivery Failure - TrustMove',
        blocks: [
          heading('Email delivery failure'),
          paragraph('Failed to deliver an email.'),
        ],
      },
    },
  };
}
