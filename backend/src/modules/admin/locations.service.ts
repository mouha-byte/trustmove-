import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';
import {
  CreateLocationDto,
  LocationQueryDto,
  UpdateLocationDto,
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
export class LocationsService {
  constructor(private supabase: SupabaseService) {}

  async list(query: LocationQueryDto) {
    const { page, pageSize } = parsePaging(query);
    const filter: Record<string, any> = {};
    const active =
      query.active !== undefined && query.active !== ''
        ? parseBoolParam(query.active)
        : undefined;
    if (active !== undefined) filter.active = active;
    if (query.regionId !== undefined) filter.region_id = query.regionId;

    return this.supabase.findMany<any>('locations', {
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
      await this.supabase.findOne<any>('locations', { id }),
      'Lieu',
    );
  }

  private async resolveKind(dto: {
    kind?: string;
    kindId?: number;
  }): Promise<{ kind: string; kind_id: number } | null> {
    if (dto.kindId == null && !dto.kind) return null;
    if (dto.kindId != null) {
      const kindRow = await this.supabase.findOne<any>('kinds', {
        id: dto.kindId,
      });
      if (!kindRow) {
        throw new BadRequestException('kindId ne correspond à aucune kind connue');
      }
      return { kind: String(kindRow.code), kind_id: Number(kindRow.id) };
    }
    const kindRow = await this.supabase.findOne<any>('kinds', {
      code: String(dto.kind).toLowerCase(),
    });
    if (!kindRow) {
      throw new BadRequestException(`kind « ${dto.kind} » inconnu`);
    }
    return { kind: String(kindRow.code), kind_id: Number(kindRow.id) };
  }

  private async assertRegionExists(regionId: number) {
    const region = await this.supabase.findOne<any>('regions', { id: regionId });
    if (!region) {
      throw new BadRequestException('regionId ne correspond à aucune région');
    }
  }

  async create(dto: CreateLocationDto) {
    const code = assertCodeFormat(dto.code);
    await assertCodeAvailable(this.supabase, 'locations', code);
    if (dto.regionId != null) await this.assertRegionExists(dto.regionId);
    const kind = await this.resolveKind(dto);
    if (!kind) {
      throw new BadRequestException('kind ou kindId est requis');
    }

    return insertCatalogRow(this.supabase, 'locations', {
      code,
      kind: kind.kind,
      kind_id: kind.kind_id,
      country: dto.country.toUpperCase(),
      region_id: dto.regionId ?? null,
      name_i18n: assertI18nMap(dto.nameI18n),
      active: dto.active ?? true,
    });
  }

  async update(rawId: string, dto: UpdateLocationDto) {
    const id = parsePositiveIntParam(rawId, 'id');
    if (id === undefined) throw new BadRequestException('id invalide');
    assertFound(await this.supabase.findOne<any>('locations', { id }), 'Lieu');

    const patch: Record<string, any> = {};
    if (dto.code !== undefined) {
      const code = assertCodeFormat(dto.code);
      await assertCodeAvailable(this.supabase, 'locations', code, id);
      patch.code = code;
    }
    if (dto.kind !== undefined || dto.kindId !== undefined) {
      const kind = await this.resolveKind({ kind: dto.kind, kindId: dto.kindId });
      patch.kind = kind?.kind ?? null;
      patch.kind_id = kind?.kind_id ?? null;
    }
    if (dto.country !== undefined) patch.country = dto.country.toUpperCase();
    if (dto.regionId !== undefined) {
      if (dto.regionId !== null) await this.assertRegionExists(dto.regionId);
      patch.region_id = dto.regionId;
    }
    if (dto.nameI18n !== undefined) patch.name_i18n = assertI18nMap(dto.nameI18n);
    if (dto.active !== undefined) patch.active = dto.active;

    if (Object.keys(patch).length === 0) {
      throw new BadRequestException('Aucun champ à mettre à jour');
    }
    const updated = await this.supabase.update<any>('locations', { id }, patch);
    return Array.isArray(updated) ? updated[0] : updated;
  }

  /**
   * Safe delete: blocked when requests or professional service areas still
   * reference the location. Deactivate instead of deleting history.
   */
  async remove(rawId: string) {
    const id = parsePositiveIntParam(rawId, 'id');
    if (id === undefined) throw new BadRequestException('id invalide');
    const existing = assertFound(
      await this.supabase.findOne<any>('locations', { id }),
      'Lieu',
    );

    const [originReqs, destReqs, proLocations] = await Promise.all([
      countReferences(this.supabase, 'requests', { origin_location_id: id }),
      countReferences(this.supabase, 'requests', { destination_location_id: id }),
      countReferences(this.supabase, 'professional_locations', {
        location_id: id,
      }),
    ]);
    const total = originReqs + destReqs + proLocations;
    if (total > 0) {
      throw new ConflictException(
        `Lieu référencé (${originReqs + destReqs} demande(s), ${proLocations} zone(s) prestataire). Désactivez-le (active=false) au lieu de le supprimer.`,
      );
    }
    await this.supabase.delete('locations', { id });
    return { deleted: true, id: existing.id, code: existing.code };
  }
}
