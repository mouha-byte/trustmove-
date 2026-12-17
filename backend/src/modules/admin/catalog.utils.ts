import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';

/**
 * Shared helpers for the Réglages administration catalog endpoints.
 * All catalog tables are tiny reference datasets, so lookups stay simple
 * findMany/findOne calls — no repository layer is warranted.
 */

export const I18N_LOCALES = ['fr', 'ar', 'en'] as const;
export type I18nLocale = (typeof I18N_LOCALES)[number];

const CODE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,62}$/;

export function assertCodeFormat(code: string, field = 'code'): string {
  const normalized = String(code ?? '')
    .trim()
    .toLowerCase();
  if (!CODE_PATTERN.test(normalized)) {
    throw new BadRequestException(
      `${field} invalide : minuscules, chiffres, '_' et '-' uniquement (2-64 caractères)`,
    );
  }
  return normalized;
}

/**
 * Validates a { fr?, ar?, en? } translation map. At least one locale must be
 * a non-empty string; unknown locales and non-string values are rejected.
 */
export function assertI18nMap(
  value: unknown,
  field = 'name_i18n',
): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException(`${field} doit être un objet de traductions`);
  }
  const out: Record<string, string> = {};
  let hasContent = false;
  for (const [locale, text] of Object.entries(value as Record<string, unknown>)) {
    if (!(I18N_LOCALES as readonly string[]).includes(locale)) {
      throw new BadRequestException(
        `${field}.${locale} : locale non supportée (${I18N_LOCALES.join(', ')})`,
      );
    }
    if (typeof text !== 'string') {
      throw new BadRequestException(`${field}.${locale} doit être une chaîne`);
    }
    const trimmed = text.trim();
    if (trimmed.length > 500) {
      throw new BadRequestException(`${field}.${locale} dépasse 500 caractères`);
    }
    if (trimmed) {
      out[locale] = trimmed;
      hasContent = true;
    }
  }
  if (!hasContent) {
    throw new BadRequestException(`${field} doit contenir au moins une traduction`);
  }
  return out;
}

/** Rejects creation/update when another row already uses the same code. */
export async function assertCodeAvailable(
  supabase: SupabaseService,
  table: string,
  code: string,
  excludeId?: number | string,
): Promise<void> {
  const existing = await supabase.findOne<any>(table, { code });
  if (!existing) return;
  if (excludeId !== undefined && String(existing.id) === String(excludeId)) {
    return;
  }
  throw new ConflictException(`Le code « ${code} » est déjà utilisé`);
}

/** Highest numeric id + 1 — fallback for tables whose PK has no default. */
export async function nextNumericId(
  supabase: SupabaseService,
  table: string,
): Promise<number> {
  const res = await supabase.findMany<any>(table, {
    select: 'id',
    orderBy: [{ column: 'id', ascending: false }],
    limit: 1,
    pageSize: 1,
  });
  const max = Number(res.data?.[0]?.id);
  return (Number.isFinite(max) ? max : 0) + 1;
}

/**
 * Inserts a catalog row. Tables whose integer PK is a plain int (no identity
 * default — the live schema is mixed) reject inserts without an explicit id;
 * in that case we retry once with max(id)+1.
 */
export async function insertCatalogRow(
  supabase: SupabaseService,
  table: string,
  row: Record<string, any>,
): Promise<any> {
  try {
    return await supabase.insert(table, row);
  } catch (err) {
    const msg = String((err as Error)?.message ?? err);
    if (!/column "?id"?|null value/i.test(msg)) throw err;
    return supabase.insert(table, { ...row, id: await nextNumericId(supabase, table) });
  }
}

/** Count rows referencing a catalog entry — used for safe-delete checks. */
export async function countReferences(
  supabase: SupabaseService,
  table: string,
  filter: Record<string, any>,
): Promise<number> {
  const res = await supabase.findMany<any>(table, {
    filter,
    select: 'id',
    pageSize: 1,
    page: 1,
    withCount: true,
  });
  return res.count ?? 0;
}

export function parsePositiveIntParam(raw: string | undefined, field: string): number | undefined {
  if (raw === undefined || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new BadRequestException(`${field} doit être un entier positif`);
  }
  return n;
}

export function parsePaging(query: {
  page?: string | number;
  pageSize?: string | number;
}): { page: number; pageSize: number } {
  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  const pageSize = Math.min(200, Math.max(1, Math.floor(Number(query.pageSize) || 20)));
  return { page, pageSize };
}

export function parseBoolParam(raw: string | undefined): boolean | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  throw new BadRequestException('Filtre booléen invalide (true/false attendu)');
}

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * JSON stored in validation_rules/options is display metadata only — it is
 * never evaluated. Still reject prototype-pollution keys defensively.
 */
export function assertSafeJson(value: unknown, field: string): void {
  const seen = new Set<unknown>();
  const walk = (v: unknown) => {
    if (!v || typeof v !== 'object' || seen.has(v)) return;
    seen.add(v);
    for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
      if (DANGEROUS_KEYS.has(k)) {
        throw new BadRequestException(`${field} contient une clé interdite « ${k} »`);
      }
      walk(child);
    }
  };
  walk(value);
}

export function assertFound<T>(row: T | null, what = 'Enregistrement'): T {
  if (!row) throw new NotFoundException(`${what} introuvable`);
  return row;
}
