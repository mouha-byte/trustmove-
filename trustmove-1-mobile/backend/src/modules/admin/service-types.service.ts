import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';
import {
  CreateServiceTypeDto,
  ServiceTypeQueryDto,
  UpdateServiceTypeDto,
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
export class ServiceTypesService {
  constructor(private supabase: SupabaseService) {}

  private async resolveKind(dto: {
    kind?: string;
    kindId?: number;
  }): Promise<{ kind: string; kind_id: number }> {
    if (dto.kindId != null) {
      const kindRow = await this.supabase.findOne<any>('kinds', {
        id: dto.kindId,
      });
      if (!kindRow) {
        throw new BadRequestException('kindId ne correspond à aucune kind connue');
      }
      return { kind: String(kindRow.code), kind_id: Number(kindRow.id) };
    }
    if (dto.kind) {
      const kindRow = await this.supabase.findOne<any>('kinds', {
        code: String(dto.kind).toLowerCase(),
      });
      if (!kindRow) {
        throw new BadRequestException(`kind « ${dto.kind} » inconnu`);
      }
      return { kind: String(kindRow.code), kind_id: Number(kindRow.id) };
    }
    throw new BadRequestException('kind ou kindId est requis');
  }

  async list(query: ServiceTypeQueryDto) {
    const { page, pageSize } = parsePaging(query);
    const active =
      query.active !== undefined && query.active !== ''
        ? parseBoolParam(query.active)
        : undefined;
    const filter: Record<string, any> = {};
    if (active !== undefined) filter.active = active;
    if (query.kind) filter.kind = String(query.kind).toLowerCase();

    return this.supabase.findMany<any>('service_types', {
      filter,
      search: query.search
        ? { term: query.search, columns: SEARCH_COLUMNS }
        : undefined,
      orderBy: [{ column: 'code', ascending: true }],
      page,
      pageSize,
      withCount: true,
    });
  }

  async findOne(rawId: string) {
    const id = parsePositiveIntParam(rawId, 'id');
    if (id === undefined) throw new BadRequestException('id invalide');
    const row = await this.supabase.findOne<any>('service_types', { id });
    return assertFound(row, 'Type de service');
  }

  async create(dto: CreateServiceTypeDto) {
    const code = assertCodeFormat(dto.code);
    await assertCodeAvailable(this.supabase, 'service_types', code);
    const kind = await this.resolveKind(dto);
    const nameI18n = assertI18nMap(dto.nameI18n);

    return insertCatalogRow(this.supabase, 'service_types', {
      code,
      kind: kind.kind,
      kind_id: kind.kind_id,
      name_i18n: nameI18n,
      active: dto.active ?? true,
    });
  }

  async update(rawId: string, dto: UpdateServiceTypeDto) {
    const id = parsePositiveIntParam(rawId, 'id');
    if (id === undefined) throw new BadRequestException('id invalide');
    const existing = assertFound(
      await this.supabase.findOne<any>('service_types', { id }),
      'Type de service',
    );

    const patch: Record<string, any> = {};
    if (dto.code !== undefined) {
      const code = assertCodeFormat(dto.code);
      await assertCodeAvailable(this.supabase, 'service_types', code, id);
      patch.code = code;
    }
    if (dto.kind !== undefined || dto.kindId !== undefined) {
      const kind = await this.resolveKind({
        kind: dto.kind ?? existing.kind,
        kindId: dto.kindId,
      });
      patch.kind = kind.kind;
      patch.kind_id = kind.kind_id;
    }
    if (dto.nameI18n !== undefined) patch.name_i18n = assertI18nMap(dto.nameI18n);
    if (dto.active !== undefined) patch.active = dto.active;

    if (Object.keys(patch).length === 0) {
      throw new BadRequestException('Aucun champ à mettre à jour');
    }
    const updated = await this.supabase.update<any>(
      'service_types',
      { id },
      patch,
    );
    return Array.isArray(updated) ? updated[0] : updated;
  }

  /**
   * Hard delete only when unreferenced. Requests and provider service
   * offerings keep historical meaning — a referenced type must be
   * deactivated instead (PATCH { active: false }).
   */
  async remove(rawId: string) {
    const id = parsePositiveIntParam(rawId, 'id');
    if (id === undefined) throw new BadRequestException('id invalide');
    const existing = assertFound(
      await this.supabase.findOne<any>('service_types', { id }),
      'Type de service',
    );

    const [requests, providerServices] = await Promise.all([
      countReferences(this.supabase, 'requests', { service_type_id: id }),
      countReferences(this.supabase, 'provider_services', {
        service_type_id: id,
      }),
    ]);
    if (requests > 0 || providerServices > 0) {
      throw new ConflictException(
        `Type de service référencé (${requests} demande(s), ${providerServices} prestation(s) prestataire). Désactivez-le (active=false) au lieu de le supprimer.`,
      );
    }
    await this.supabase.delete('service_types', { id });
    return { deleted: true, id: existing.id, code: existing.code };
  }
}
