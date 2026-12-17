import { BadRequestException, Injectable } from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';
import {
  CreateNotificationTemplateDto,
  NotificationTemplateQueryDto,
  UpdateNotificationTemplateDto,
} from './dto/catalog.dto.js';
import { assertFound, I18N_LOCALES, parsePaging } from './catalog.utils.js';

/**
 * notification_templates has a composite primary key (code, locale) — there
 * is no surrogate id and no active/channel columns in the live schema.
 *
 * Frontend contract: the template `code` travels in the path
 * (`/admin/notification-templates/:code`) and `locale` as a query parameter
 * (`?locale=fr`), matching adminCatalog.service.ts.
 *
 * Templates are copy only: editing one never triggers a notification send.
 */
@Injectable()
export class NotificationTemplatesService {
  constructor(private supabase: SupabaseService) {}

  private assertLocale(locale: string | undefined): string {
    if (!locale || !(I18N_LOCALES as readonly string[]).includes(locale)) {
      throw new BadRequestException(
        `locale requise et invalide : ${I18N_LOCALES.join(', ')} (paramètre ?locale=)`,
      );
    }
    return locale;
  }

  async list(query: NotificationTemplateQueryDto) {
    const { page, pageSize } = parsePaging(query);
    const filter: Record<string, any> = {};
    if (query.code) filter.code = query.code;
    if (query.locale) filter.locale = query.locale;

    return this.supabase.findMany<any>('notification_templates', {
      filter,
      search: query.search
        ? {
            term: query.search,
            columns: ['code', 'title', 'body'],
          }
        : undefined,
      orderBy: [
        { column: 'code', ascending: true },
        { column: 'locale', ascending: true },
      ],
      page,
      pageSize,
      withCount: true,
    });
  }

  async findOne(code: string, locale?: string) {
    const loc = this.assertLocale(locale);
    return assertFound(
      await this.supabase.findOne<any>('notification_templates', {
        code,
        locale: loc,
      }),
      'Template de notification',
    );
  }

  async create(dto: CreateNotificationTemplateDto) {
    const existing = await this.supabase.findOne<any>(
      'notification_templates',
      { code: dto.code, locale: dto.locale },
    );
    if (existing) {
      throw new BadRequestException(
        `Le template « ${dto.code} » existe déjà pour la locale « ${dto.locale} »`,
      );
    }
    return this.supabase.insert('notification_templates', {
      code: dto.code,
      locale: dto.locale,
      title: dto.title.trim(),
      body: dto.body.trim(),
    });
  }

  async update(
    code: string,
    locale: string | undefined,
    dto: UpdateNotificationTemplateDto,
  ) {
    const loc = this.assertLocale(locale);
    const existing = assertFound(
      await this.supabase.findOne<any>('notification_templates', {
        code,
        locale: loc,
      }),
      'Template de notification',
    );

    // code/locale are the composite PK: changing them means delete+create.
    if (dto.code !== undefined && dto.code !== existing.code) {
      throw new BadRequestException(
        "Le code d'un template ne peut pas être modifié (clé primaire). Supprimez et recréez le template.",
      );
    }
    if (dto.locale !== undefined && dto.locale !== loc) {
      throw new BadRequestException(
        "La locale d'un template ne peut pas être modifiée (clé primaire).",
      );
    }

    const patch: Record<string, any> = {};
    if (dto.title !== undefined) patch.title = dto.title.trim();
    if (dto.body !== undefined) patch.body = dto.body.trim();
    if (Object.keys(patch).length === 0) {
      throw new BadRequestException('Aucun champ à mettre à jour');
    }
    const updated = await this.supabase.update<any>(
      'notification_templates',
      { code: existing.code, locale: existing.locale },
      patch,
    );
    return Array.isArray(updated) ? updated[0] : updated;
  }

  async remove(code: string, locale?: string) {
    const loc = this.assertLocale(locale);
    const existing = assertFound(
      await this.supabase.findOne<any>('notification_templates', {
        code,
        locale: loc,
      }),
      'Template de notification',
    );
    await this.supabase.delete('notification_templates', {
      code: existing.code,
      locale: existing.locale,
    });
    return {
      deleted: true,
      id: `${existing.code}:${existing.locale}`,
    };
  }
}
