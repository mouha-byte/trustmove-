import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';
import {
  CreateDocumentTypeDto,
  DocumentTypeQueryDto,
  UpdateDocumentTypeDto,
} from './dto/catalog.dto.js';
import {
  assertCodeAvailable,
  assertCodeFormat,
  assertFound,
  assertI18nMap,
  countReferences,
  insertCatalogRow,
  parseBoolParam,
  parsePaging,
  parsePositiveIntParam,
} from './catalog.utils.js';

const SEARCH_COLUMNS = [
  'code',
  'name_i18n->>fr',
  'name_i18n->>ar',
  'name_i18n->>en',
];

@Injectable()
export class DocumentTypesService {
  constructor(private supabase: SupabaseService) {}

  async list(query: DocumentTypeQueryDto) {
    const { page, pageSize } = parsePaging(query);
    const filter: Record<string, any> = {};
    const active =
      query.active !== undefined && query.active !== ''
        ? parseBoolParam(query.active)
        : undefined;
    if (active !== undefined) filter.active = active;
    if (query.appliesTo) filter.applies_to = query.appliesTo;

    return this.supabase.findMany<any>('document_types', {
      filter,
      search: query.search
        ? { term: query.search, columns: SEARCH_COLUMNS }
        : undefined,
      orderBy: [{ column: 'id', ascending: true }],
      page,
      pageSize,
      withCount: true,
    });
  }

  async findOne(rawId: string) {
    const id = parsePositiveIntParam(rawId, 'id');
    if (id === undefined) throw new BadRequestException('id invalide');
    return assertFound(
      await this.supabase.findOne<any>('document_types', { id }),
      'Type de document',
    );
  }

  async create(dto: CreateDocumentTypeDto) {
    const code = assertCodeFormat(dto.code);
    await assertCodeAvailable(this.supabase, 'document_types', code);

    return insertCatalogRow(this.supabase, 'document_types', {
      code,
      applies_to: dto.appliesTo,
      required_for: dto.requiredFor ?? null,
      name_i18n: assertI18nMap(dto.nameI18n),
      active: dto.active ?? true,
    });
  }

  async update(rawId: string, dto: UpdateDocumentTypeDto) {
    const id = parsePositiveIntParam(rawId, 'id');
    if (id === undefined) throw new BadRequestException('id invalide');
    assertFound(
      await this.supabase.findOne<any>('document_types', { id }),
      'Type de document',
    );

    const patch: Record<string, any> = {};
    if (dto.code !== undefined) {
      const code = assertCodeFormat(dto.code);
      await assertCodeAvailable(this.supabase, 'document_types', code, id);
      patch.code = code;
    }
    if (dto.appliesTo !== undefined) patch.applies_to = dto.appliesTo;
    if (dto.requiredFor !== undefined) patch.required_for = dto.requiredFor;
    if (dto.nameI18n !== undefined) patch.name_i18n = assertI18nMap(dto.nameI18n);
    if (dto.active !== undefined) patch.active = dto.active;

    if (Object.keys(patch).length === 0) {
      throw new BadRequestException('Aucun champ à mettre à jour');
    }
    const updated = await this.supabase.update<any>(
      'document_types',
      { id },
      patch,
    );
    return Array.isArray(updated) ? updated[0] : updated;
  }

  /**
   * Safe delete: blocked when provider/request/user documents or provider
   * document requirements already use the type — historical uploads must
   * keep resolving their type. Missing optional tables count as 0.
   */
  async remove(rawId: string) {
    const id = parsePositiveIntParam(rawId, 'id');
    if (id === undefined) throw new BadRequestException('id invalide');
    const existing = assertFound(
      await this.supabase.findOne<any>('document_types', { id }),
      'Type de document',
    );

    const safeCount = (table: string) =>
      countReferences(this.supabase, table, { document_type_id: id }).catch(
        () => 0,
      );
    const [providerDocs, requestDocs, requirements, userDocs] =
      await Promise.all([
        safeCount('provider_documents'),
        safeCount('request_documents'),
        safeCount('provider_document_requirements'),
        safeCount('user_documents'),
      ]);
    const total = providerDocs + requestDocs + requirements + userDocs;
    if (total > 0) {
      throw new ConflictException(
        `Type de document référencé par ${total} document(s) existant(s). Désactivez-le (active=false) au lieu de le supprimer.`,
      );
    }
    await this.supabase.delete('document_types', { id });
    return { deleted: true, id: existing.id, code: existing.code };
  }
}
