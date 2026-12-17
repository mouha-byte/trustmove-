import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';
import {
  CreateFormFieldDto,
  FormFieldQueryDto,
  UpdateFormFieldDto,
} from './dto/catalog.dto.js';
import {
  assertFound,
  assertI18nMap,
  assertSafeJson,
  parseBoolParam,
  parsePaging,
} from './catalog.utils.js';

const SEARCH_COLUMNS = [
  'field_code',
  'form_code',
  'label_i18n->>fr',
  'label_i18n->>ar',
  'label_i18n->>en',
];

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Display-configuration CRUD for form_field_definitions.
 *
 * IMPORTANT: rows here only describe how the frontend may *render* a field.
 * They never relax backend validation — request/transit/offer DTOs remain
 * authoritative for required fields, types and business rules.
 */
@Injectable()
export class FormFieldsService {
  constructor(private supabase: SupabaseService) {}

  async list(query: FormFieldQueryDto) {
    const { page, pageSize } = parsePaging(query);
    const filter: Record<string, any> = {};
    if (query.formCode) filter.form_code = query.formCode;
    if (query.fieldType) filter.field_type = query.fieldType;
    if (query.isRequired !== undefined && query.isRequired !== '') {
      filter.is_required = parseBoolParam(query.isRequired);
    }
    const isActive =
      query.active !== undefined && query.active !== ''
        ? parseBoolParam(query.active)
        : undefined;
    if (isActive !== undefined) filter.is_active = isActive;

    return this.supabase.findMany<any>('form_field_definitions', {
      filter,
      search: query.search
        ? { term: query.search, columns: SEARCH_COLUMNS }
        : undefined,
      orderBy: [
        { column: 'form_code', ascending: true },
        { column: 'display_order', ascending: true },
      ],
      page,
      pageSize,
      withCount: true,
    });
  }

  async findOne(rawId: string) {
    if (!UUID_RE.test(rawId)) {
      throw new BadRequestException('id doit être un UUID');
    }
    return assertFound(
      await this.supabase.findOne<any>('form_field_definitions', { id: rawId }),
      'Champ de formulaire',
    );
  }

  private async assertFieldKeyAvailable(
    formCode: string,
    fieldCode: string,
    excludeId?: string,
  ) {
    const res = await this.supabase.findMany<any>('form_field_definitions', {
      filter: { form_code: formCode, field_code: fieldCode },
      pageSize: 5,
    });
    const clash = res.data.find((r: any) => String(r.id) !== String(excludeId));
    if (clash) {
      throw new ConflictException(
        `Le champ « ${fieldCode} » existe déjà pour le formulaire « ${formCode} »`,
      );
    }
  }

  async create(dto: CreateFormFieldDto) {
    await this.assertFieldKeyAvailable(dto.formCode, dto.fieldCode);
    if (dto.validationRules) assertSafeJson(dto.validationRules, 'validationRules');
    if (dto.options) assertSafeJson(dto.options, 'options');
    return this.supabase.insert('form_field_definitions', {
      form_code: dto.formCode,
      field_code: dto.fieldCode,
      label_i18n: assertI18nMap(dto.labelI18n, 'labelI18n'),
      field_type: dto.fieldType,
      is_required: dto.isRequired ?? false,
      is_active: dto.isActive ?? true,
      validation_rules: dto.validationRules ?? {},
      options: dto.options ?? [],
      display_order: dto.displayOrder ?? 0,
    });
  }

  async update(rawId: string, dto: UpdateFormFieldDto) {
    const existing = await this.findOne(rawId);
    const nextForm = dto.formCode ?? existing.form_code;
    const nextField = dto.fieldCode ?? existing.field_code;
    if (nextForm !== existing.form_code || nextField !== existing.field_code) {
      await this.assertFieldKeyAvailable(nextForm, nextField, existing.id);
    }

    const patch: Record<string, any> = {};
    if (dto.formCode !== undefined) patch.form_code = dto.formCode;
    if (dto.fieldCode !== undefined) patch.field_code = dto.fieldCode;
    if (dto.labelI18n !== undefined) {
      patch.label_i18n = assertI18nMap(dto.labelI18n, 'labelI18n');
    }
    if (dto.fieldType !== undefined) patch.field_type = dto.fieldType;
    if (dto.isRequired !== undefined) patch.is_required = dto.isRequired;
    if (dto.isActive !== undefined) patch.is_active = dto.isActive;
    if (dto.validationRules != null) {
      assertSafeJson(dto.validationRules, 'validationRules');
    }
    if (dto.options != null) assertSafeJson(dto.options, 'options');
    if (dto.validationRules !== undefined) {
      patch.validation_rules = dto.validationRules ?? {};
    }
    if (dto.options !== undefined) patch.options = dto.options ?? [];
    if (dto.displayOrder !== undefined) patch.display_order = dto.displayOrder;

    if (Object.keys(patch).length === 0) {
      throw new BadRequestException('Aucun champ à mettre à jour');
    }
    const updated = await this.supabase.update<any>(
      'form_field_definitions',
      { id: existing.id },
      patch,
    );
    return Array.isArray(updated) ? updated[0] : updated;
  }

  async remove(rawId: string) {
    const existing = await this.findOne(rawId);
    await this.supabase.delete('form_field_definitions', { id: existing.id });
    return { deleted: true, id: existing.id };
  }
}
