/**
 * Services & zones tab sections: service types, regions, locations.
 * Each section is a CrudSection wired to its admin service; forms use the
 * real reference tables (kinds, regions) for foreign-key selectors.
 */

import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import { ENDPOINTS } from '../../api/endpoints';
import { unwrapRows, i18nLabel } from '../../lib/adminCatalog';
import { locationsAdmin, regionsAdmin, serviceTypesAdmin } from '../../services/adminCatalog.service';
import type {
  Location,
  LocationInput,
  Region,
  RegionInput,
  ServiceType,
  ServiceTypeInput,
} from '../../types/admin';
import {
  ActiveToggle,
  CrudSection,
  FormFooter,
  I18nEditor,
  type FormCtx,
} from './shared';

// ---------- shared reference lookups ----------

interface KindOption { id: number; code: string; label: string }

function useKinds(): KindOption[] {
  const [kinds, setKinds] = useState<KindOption[]>([]);
  useEffect(() => {
    let mounted = true;
    api.get<unknown>(ENDPOINTS.reference.kinds)
      .then((res) => {
        if (!mounted) return;
        setKinds(
          unwrapRows<Record<string, unknown>>(res)
            .map((k) => ({
              id: Number(k.id),
              code: String(k.code ?? ''),
              label: i18nLabel(k.label_i18n ?? k.labelI18n ?? k.label_fr ?? k.code, String(k.code ?? '')),
            }))
            .filter((k) => k.id > 0),
        );
      })
      .catch(() => { /* selector stays empty; backend validation will report */ });
    return () => { mounted = false; };
  }, []);
  return kinds;
}

function useRegionOptions(): Region[] {
  const [regions, setRegions] = useState<Region[]>([]);
  useEffect(() => {
    let mounted = true;
    regionsAdmin.list()
      .then((res) => { if (mounted) setRegions(res.rows); })
      .catch(() => {});
    return () => { mounted = false; };
  }, []);
  return regions;
}

// ---------- Service types ----------

function ServiceTypeForm({ mode, initial, busy, error, submit, cancel }: FormCtx<ServiceType, ServiceTypeInput>) {
  const kinds = useKinds();
  const [code, setCode] = useState(initial?.code ?? '');
  const [kindId, setKindId] = useState<number>(initial?.kindId ?? 0);
  const [nameI18n, setNameI18n] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(initial?.nameI18n ?? {})) if (v) out[k] = v;
    return out;
  });
  const [active, setActive] = useState(initial?.active ?? true);
  const [err, setErr] = useState<string | null>(null);

  const kind = kinds.find((k) => k.id === kindId);

  const doSubmit = () => {
    const c = code.trim();
    if (!c) return setErr('Le code est obligatoire.');
    if (!nameI18n.fr?.trim() && !nameI18n.en?.trim() && !nameI18n.ar?.trim())
      return setErr('Au moins une traduction du nom est obligatoire.');
    if (!kindId) return setErr('Le type (kind) est obligatoire.');
    submit({
      code: c,
      kind: kind?.code ?? initial?.kind ?? '',
      kindId,
      nameI18n,
      active,
    });
  };

  return (
    <>
      {error && <div className="notice warn" style={{ marginBottom: 12 }}>{error}</div>}
      {err && <div className="error-text" style={{ marginBottom: 10 }}>{err}</div>}
      <div className="field">
        <label>Code *</label>
        <input className="input mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ex. TRANSIT_ROUTIER" />
      </div>
      <div className="field">
        <label>Type de prestation (kind) *</label>
        <select className="select" value={kindId || ''} onChange={(e) => setKindId(Number(e.target.value))}>
          <option value="">— Sélectionner —</option>
          {kinds.map((k) => <option key={k.id} value={k.id}>{k.label} ({k.code})</option>)}
        </select>
        <span className="hint">Types gérés par le backend (table kinds).</span>
      </div>
      <div className="field">
        <label>Nom traduit *</label>
        <I18nEditor value={nameI18n} onChange={setNameI18n} required />
      </div>
      <label className="row" style={{ gap: 8, marginBottom: 14 }}>
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
        <span>Actif</span>
      </label>
      <FormFooter busy={busy} onCancel={cancel} onSubmit={doSubmit} submitLabel={mode === 'create' ? 'Créer' : 'Enregistrer'} />
    </>
  );
}

export function ServiceTypesSection() {
  const [tick, setTick] = useState(0);
  return (
    <CrudSection<ServiceType, ServiceTypeInput>
      reloadKey={tick}
      title="Types de services"
      description="Catalogue des prestations proposées (table service_types)."
      service={serviceTypesAdmin}
      getId={(r) => r.id}
      getLabel={(r) => r.code}
      searchText={(r) => `${r.code} ${i18nLabel(r.nameI18n)} ${r.kind}`}
      emptyText="Aucun type de service."
      columns={[
        { header: 'Code', render: (r) => <span className="mono">{r.code}</span> },
        { header: 'Nom', render: (r) => i18nLabel(r.nameI18n) },
        { header: 'Kind', render: (r) => <span className="mono">{r.kind || `#${r.kindId}`}</span> },
        {
          header: 'Statut',
          render: (r) => (
            <ActiveToggle
              active={r.active}
              onToggle={async () => {
                await serviceTypesAdmin.update(r.id, {
                  code: r.code, kind: r.kind, kindId: r.kindId,
                  nameI18n: r.nameI18n, active: !r.active,
                });
                setTick((t) => t + 1);
              }}
            />
          ),
        },
      ]}
      renderForm={(ctx) => <ServiceTypeForm {...ctx} />}
    />
  );
}

// ---------- Regions ----------

function RegionForm({ mode, initial, busy, error, submit, cancel }: FormCtx<Region, RegionInput>) {
  const regions = useRegionOptions();
  const [code, setCode] = useState(initial?.code ?? '');
  const [country, setCountry] = useState(initial?.country ?? 'TN');
  const [parentId, setParentId] = useState<number | ''>(initial?.parentId ?? '');
  const [nameI18n, setNameI18n] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(initial?.nameI18n ?? {})) if (v) out[k] = v;
    return out;
  });
  const [active, setActive] = useState(initial?.active ?? true);
  const [err, setErr] = useState<string | null>(null);

  const parents = regions.filter((r) => r.id !== initial?.id);
  const doSubmit = () => {
    const c = code.trim();
    if (!c) return setErr('Le code est obligatoire.');
    if (!country.trim()) return setErr('Le pays est obligatoire.');
    submit({
      code: c,
      country: country.trim(),
      parentId: parentId === '' ? null : Number(parentId),
      nameI18n,
      active,
    });
  };

  return (
    <>
      {error && <div className="notice warn" style={{ marginBottom: 12 }}>{error}</div>}
      {err && <div className="error-text" style={{ marginBottom: 10 }}>{err}</div>}
      <div className="grid cols-2">
        <div className="field">
          <label>Code *</label>
          <input className="input mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ex. TN-NORD" />
        </div>
        <div className="field">
          <label>Pays / code pays *</label>
          <input className="input" value={country} onChange={(e) => setCountry(e.target.value)} placeholder="TN" />
        </div>
      </div>
      <div className="field">
        <label>Région parente (optionnel)</label>
        <select className="select" value={parentId} onChange={(e) => setParentId(e.target.value === '' ? '' : Number(e.target.value))}>
          <option value="">— Aucune —</option>
          {parents.map((r) => <option key={r.id} value={r.id}>{i18nLabel(r.nameI18n, r.code)} ({r.code})</option>)}
        </select>
      </div>
      <div className="field">
        <label>Nom traduit</label>
        <I18nEditor value={nameI18n} onChange={setNameI18n} />
      </div>
      <label className="row" style={{ gap: 8, marginBottom: 14 }}>
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
        <span>Actif</span>
      </label>
      <FormFooter busy={busy} onCancel={cancel} onSubmit={doSubmit} submitLabel={mode === 'create' ? 'Créer' : 'Enregistrer'} />
    </>
  );
}

export function RegionsSection() {
  const [tick, setTick] = useState(0);
  return (
    <CrudSection<Region, RegionInput>
      reloadKey={tick}
      title="Régions"
      description="Régions d’intervention (table regions)."
      service={regionsAdmin}
      getId={(r) => r.id}
      getLabel={(r) => r.code}
      searchText={(r) => `${r.code} ${i18nLabel(r.nameI18n)} ${r.country}`}
      emptyText="Aucune région."
      columns={[
        { header: 'Code', render: (r) => <span className="mono">{r.code}</span> },
        { header: 'Nom', render: (r) => i18nLabel(r.nameI18n, r.code) },
        { header: 'Pays', render: (r) => r.country },
        {
          header: 'Statut',
          render: (r) => (
            <ActiveToggle
              active={r.active}
              onToggle={async () => {
                await regionsAdmin.update(r.id, {
                  code: r.code, country: r.country, parentId: r.parentId,
                  nameI18n: r.nameI18n, active: !r.active,
                });
                setTick((t) => t + 1);
              }}
            />
          ),
        },
      ]}
      renderForm={(ctx) => <RegionForm {...ctx} />}
    />
  );
}

// ---------- Locations ----------

function LocationForm({ mode, initial, busy, error, submit, cancel }: FormCtx<Location, LocationInput>) {
  const kinds = useKinds();
  const regions = useRegionOptions();
  const [code, setCode] = useState(initial?.code ?? '');
  const [kindId, setKindId] = useState<number>(initial?.kindId ?? 0);
  const [regionId, setRegionId] = useState<number | ''>(initial?.regionId ?? '');
  const [country, setCountry] = useState((initial?.country ?? 'TN').trim());
  const [nameI18n, setNameI18n] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(initial?.nameI18n ?? {})) if (v) out[k] = v;
    return out;
  });
  const [active, setActive] = useState(initial?.active ?? true);
  const [err, setErr] = useState<string | null>(null);

  const kind = kinds.find((k) => k.id === kindId);
  const doSubmit = () => {
    const c = code.trim();
    if (!c) return setErr('Le code est obligatoire.');
    if (!kindId) return setErr('Le type est obligatoire.');
    if (!nameI18n.fr?.trim()) return setErr('Le nom en français est obligatoire : c’est lui que l’application affiche.');
    submit({
      code: c,
      kind: kind?.code ?? initial?.kind ?? '',
      country,
      regionId: country !== 'TN' || regionId === '' ? null : Number(regionId),
      kindId,
      nameI18n,
      active,
    });
  };

  return (
    <>
      {error && <div className="notice warn" style={{ marginBottom: 12 }}>{error}</div>}
      {err && <div className="error-text" style={{ marginBottom: 10 }}>{err}</div>}
      <div className="field">
        <label>Code *</label>
        <input className="input mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ex. port_gabes" />
        <span className="hint">Minuscules, chiffres et « _ » seulement.</span>
      </div>
      <div className="field">
        <label>Pays *</label>
        <select className="select" value={country} onChange={(e) => setCountry(e.target.value)}>
          <option value="TN">Tunisie</option>
          <option value="CN">Chine</option>
        </select>
      </div>
      <div className="grid cols-2">
        <div className="field">
          <label>Type *</label>
          <select className="select" value={kindId || ''} onChange={(e) => setKindId(Number(e.target.value))}>
            <option value="">— Sélectionner —</option>
            {kinds.filter((k) => ['port', 'airport', 'city'].includes(k.code)).map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label>Région</label>
          <select className="select" disabled={country !== 'TN'} value={country === 'TN' ? regionId : ''} onChange={(e) => setRegionId(e.target.value === '' ? '' : Number(e.target.value))}>
            <option value="">— Aucune —</option>
            {regions.map((r) => <option key={r.id} value={r.id}>{i18nLabel(r.nameI18n, r.code)} ({r.code})</option>)}
          </select>
        </div>
      </div>
      <div className="field">
        <label>Nom traduit</label>
        <I18nEditor value={nameI18n} onChange={setNameI18n} />
      </div>
      <label className="row" style={{ gap: 8, marginBottom: 14 }}>
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
        <span>Actif</span>
      </label>
      <FormFooter busy={busy} onCancel={cancel} onSubmit={doSubmit} submitLabel={mode === 'create' ? 'Créer' : 'Enregistrer'} />
    </>
  );
}

export function LocationsSection() {
  const [tick, setTick] = useState(0);
  const [regionFilter, setRegionFilter] = useState<number | ''>('');
  const regions = useRegionOptions();
  const [regionNames, setRegionNames] = useState<Map<number, string>>(new Map());

  useEffect(() => {
    const m = new Map<number, string>();
    regions.forEach((r) => m.set(r.id, i18nLabel(r.nameI18n, r.code)));
    setRegionNames(m);
  }, [regions]);

  // locationsAdmin.list passes regionId to both admin and reference endpoints.
  const service = useMemo(
    () => ({
      list: () => locationsAdmin.list(regionFilter === '' ? undefined : Number(regionFilter)),
      create: locationsAdmin.create,
      update: locationsAdmin.update,
      remove: locationsAdmin.remove,
    }),
    [regionFilter],
  );

  return (
    <CrudSection<Location, LocationInput>
      key={regionFilter}
      reloadKey={tick}
      title="Lieux de départ et d’arrivée"
      description="Ports, aéroports et villes proposés dans l’application. Un lieu inactif n’est plus proposé. Les transitaires choisissent les lieux tunisiens dans leurs zones."
      service={service}
      getId={(r) => r.id}
      getLabel={(r) => r.code}
      searchText={(r) => `${r.code} ${i18nLabel(r.nameI18n)} ${r.kind} ${regionNames.get(r.regionId ?? -1) ?? ''}`}
      emptyText="Aucun lieu."
      toolbar={
        <select
          className="select"
          style={{ width: 'auto', minWidth: 180 }}
          value={regionFilter}
          onChange={(e) => setRegionFilter(e.target.value === '' ? '' : Number(e.target.value))}
          aria-label="Filtrer par région"
        >
          <option value="">Toutes les régions</option>
          {regions.map((r) => <option key={r.id} value={r.id}>{i18nLabel(r.nameI18n, r.code)}</option>)}
        </select>
      }
      columns={[
        { header: 'Code', render: (r) => <span className="mono">{r.code}</span> },
        { header: 'Nom', render: (r) => i18nLabel(r.nameI18n, r.code) },
        { header: 'Type', render: (r) => <span className="mono">{r.kind || '—'}</span> },
        { header: 'Pays', render: (r) => (r.country?.trim() === 'CN' ? 'Chine' : 'Tunisie') },
        { header: 'Région', render: (r) => (r.regionId != null ? regionNames.get(r.regionId) ?? `#${r.regionId}` : '—') },
        {
          header: 'Statut',
          render: (r) => (
            <ActiveToggle
              active={r.active}
              onToggle={async () => {
                await locationsAdmin.update(r.id, {
                  code: r.code, kind: r.kind, country: r.country,
                  regionId: r.regionId, kindId: r.kindId,
                  nameI18n: r.nameI18n, active: !r.active,
                });
                setTick((t) => t + 1);
              }}
            />
          ),
        },
      ]}
      renderForm={(ctx) => <LocationForm {...ctx} />}
    />
  );
}
