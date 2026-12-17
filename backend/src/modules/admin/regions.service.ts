import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';
import {
  CreateRegionDto,
  UpdateRegionDto,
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
  'country',
  'name_i18n->>fr',
  'name_i18n->>ar',
  'name_i18n->>en',
];

@Injectable()
export class RegionsService {
  constructor(private supabase: SupabaseService) {}

  async list(query: {
    search?: string;
    active?: string;
    page?: number | string;
    pageSize?: number | string;
  }) {
    const { page, pageSize } = parsePaging(query);
    const active =
      query.active !== undefined && query.active !== ''
        ? parseBoolParam(query.active)
        : undefined;
    return this.supabase.findMany<any>('regions', {
      filter: active !== undefined ? { active } : {},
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
      await this.supabase.findOne<any>('regions', { id }),
      'Région',
    );
  }

  private async assertParentExists(parentId: number | null | undefined, selfId?: number) {
    if (parentId === undefined || parentId === null) return;
    if (selfId !== undefined && parentId === selfId) {
      throw new BadRequestException('Une région ne peut pas être son propre parent');
    }
    const parent = await this.supabase.findOne<any>('regions', { id: parentId });
    if (!parent) {
      throw new BadRequestException('parentId ne correspond à aucune région');
    }
  }

  async create(dto: CreateRegionDto) {
    const code = assertCodeFormat(dto.code);
    await assertCodeAvailable(this.supabase, 'regions', code);
    await this.assertParentExists(dto.parentId);

    return insertCatalogRow(this.supabase, 'regions', {
      code,
      country: dto.country.toUpperCase(),
      parent_id: dto.parentId ?? null,
      name_i18n: assertI18nMap(dto.nameI18n),
      active: dto.active ?? true,
    });
  }

  async update(rawId: string, dto: UpdateRegionDto) {
    const id = parsePositiveIntParam(rawId, 'id');
    if (id === undefined) throw new BadRequestException('id invalide');
    assertFound(await this.supabase.findOne<any>('regions', { id }), 'Région');

    const patch: Record<string, any> = {};
    if (dto.code !== undefined) {
      const code = assertCodeFormat(dto.code);
      await assertCodeAvailable(this.supabase, 'regions', code, id);
      patch.code = code;
    }
    if (dto.country !== undefined) patch.country = dto.country.toUpperCase();
    if (dto.parentId !== undefined) {
      await this.assertParentExists(dto.parentId, id);
      patch.parent_id = dto.parentId;
    }
    if (dto.nameI18n !== undefined) patch.name_i18n = assertI18nMap(dto.nameI18n);
    if (dto.active !== undefined) patch.active = dto.active;

    if (Object.keys(patch).length === 0) {
      throw new BadRequestException('Aucun champ à mettre à jour');
    }
    const updated = await this.supabase.update<any>('regions', { id }, patch);
    return Array.isArray(updated) ? updated[0] : updated;
  }

  /**
   * Safe delete: blocked when locations, requests or child regions still
   * reference the region. Deactivate (active=false) instead.
   */
  async remove(rawId: string) {
    const id = parsePositiveIntParam(rawId, 'id');
    if (id === undefined) throw new BadRequestException('id invalide');
    const existing = assertFound(
      await this.supabase.findOne<any>('regions', { id }),
      'Région',
    );

    const [locations, originReqs, destReqs, children] = await Promise.all([
      countReferences(this.supabase, 'locations', { region_id: id }),
      countReferences(this.supabase, 'requests', { origin_region_id: id }),
      countReferences(this.supabase, 'requests', { destination_region_id: id }),
      countReferences(this.supabase, 'regions', { parent_id: id }),
    ]);
    const total = locations + originReqs + destReqs + children;
    if (total > 0) {
      throw new ConflictException(
        `Région référencée (${locations} lieu(x), ${originReqs + destReqs} demande(s), ${children} sous-région(s)). Désactivez-la (active=false) au lieu de la supprimer.`,
      );
    }
    await this.supabase.delete('regions', { id });
    return { deleted: true, id: existing.id, code: existing.code };
  }
}
