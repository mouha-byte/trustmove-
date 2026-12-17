/**
 * Réglages admin sections: document types, dynamic form fields,
 * notification templates. All wired to /admin/* CRUD contracts; lists fall
 * back to public reference data (read-only) until the admin API ships.
 */

import { useState } from 'react';
import {
  documentTypesAdmin,
  formFieldsAdmin,
  notificationTemplatesAdmin,
} from '../../services/adminCatalog.service';
import type {
  DocumentTypeAdmin,
  DocumentTypeInput,
  FormFieldDefinition,
  FormFieldInput,
  FormFieldOption,
  I18nText,
  NotificationTemplate,
  NotificationTemplateInput,
} from '../../types/admin';
import { FORM_FIELD_TYPES } from '../../types/admin';
import {
  ActiveToggle,
  CrudSection,
  FormFooter,
  I18nEditor,
  StatusBadge,
  type FormCtx,
} from './shared';
import { i18nLabel } from '../../lib/adminCatalog';
import { Plus, Trash2 } from 'lucide-react';

const APPLIES_TO_OPTIONS = [
  { value: 'provider', label: 'Prestataire (TRANSITAIRE)' },
  { value: 'request', label: 'Demande / Transit (CLIENT)' },
  { value: 'any', label: 'Tous' },
];

const REQUIRED_FOR_OPTIONS = [
  { value: '', label: '— Aucun —' },
  { value: 'verification', label: 'Vérification du compte' },
  { value: 'clearance', label: 'Dédouanement' },
  { value: 'transport', label: 'Transport' },
  { value: 'optional', label: 'Optionnel' },
];

const LOCALES = ['fr', 'ar', 'en'];

// ---------- Document types ----------

function DocumentTypeForm({ mode, initial, busy, error, submit, cancel }: FormCtx<DocumentTypeAdmin, DocumentTypeInput>) {
  const [code, setCode] = useState(initial?.code ?? '');
  const [appliesTo, setAppliesTo] = useState(initial?.appliesTo ?? 'any');
  const [requiredFor, setRequiredFor] = useState(initial?.requiredFor ?? '');
  const [nameI18n, setNameI18n] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(initial?.nameI18n ?? {})) if (v) out[k] = v;
    return out;
  });
  const [active, setActive] = useState(initial?.active ?? true);
  const [err, setErr] = useState<string | null>(null);

  const doSubmit = () => {
    const c = code.trim();
    if (!/^[a-z0-9_]+$/.test(c)) return setErr('Code : lettres minuscules, chiffres et _ uniquement.');
    if (!nameI18n.fr?.trim()) return setErr('Le nom français est obligatoire.');
    submit({
      code: c,
      appliesTo,
      requiredFor: requiredFor || null,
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
        <input className="input mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ex. commercial_invoice" />
        <span className="hint">Identifiant stable utilisé par le backend — ne pas renommer un type existant utilisé par des documents.</span>
      </div>
      <div className="grid cols-2">
        <div className="field">
          <label>Portée (applies_to)</label>
          <select className="select" value={appliesTo} onChange={(e) => setAppliesTo(e.target.value)}>
            {APPLIES_TO_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label>Nécessaire pour (required_for)</label>
          <select className="select" value={requiredFor} onChange={(e) => setRequiredFor(e.target.value)}>
            {REQUIRED_FOR_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
      </div>
      <div className="field">
        <label>Nom traduit *</label>
        <I18nEditor value={nameI18n} onChange={setNameI18n} required />
      </div>
      <label className="row" style={{ gap: 8, marginBottom: 14 }}>
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
        <span>Actif</span>
      </label>
      <p className="hint">Modifier un type ne change pas les documents déjà téléversés.</p>
      <FormFooter busy={busy} onCancel={cancel} onSubmit={doSubmit} submitLabel={mode === 'create' ? 'Créer' : 'Enregistrer'} />
    </>
  );
}

export function DocumentTypesSection() {
  const [tick, setTick] = useState(0);
  return (
    <CrudSection<DocumentTypeAdmin, DocumentTypeInput>
      reloadKey={tick}
      title="Types de documents"
      description="Catalogue des types de documents (table document_types)."
      service={documentTypesAdmin}
      getId={(r) => r.id}
      getLabel={(r) => r.code}
      searchText={(r) => `${r.code} ${i18nLabel(r.nameI18n)} ${r.appliesTo} ${r.requiredFor ?? ''}`}
      emptyText="Aucun type de document."
      columns={[
        { header: 'Code', render: (r) => <span className="mono">{r.code}</span> },
        { header: 'Nom', render: (r) => i18nLabel(r.nameI18n, r.code) },
        { header: 'Portée', render: (r) => r.appliesTo || '—' },
        { header: 'Requis pour', render: (r) => r.requiredFor || '—' },
        {
          header: 'Statut',
          render: (r) => (
            <ActiveToggle
              active={r.active}
              onToggle={async () => {
                await documentTypesAdmin.update(r.id, {
                  code: r.code, appliesTo: r.appliesTo, requiredFor: r.requiredFor,
                  nameI18n: r.nameI18n, active: !r.active,
                });
                setTick((t) => t + 1);
              }}
            />
          ),
        },
      ]}
      renderForm={(ctx) => <DocumentTypeForm {...ctx} />}
    />
  );
}

// ---------- Form fields ----------

const FIELD_TYPE_LABELS: Record<string, string> = {
  text: 'Texte', textarea: 'Zone de texte', number: 'Nombre', date: 'Date',
  select: 'Liste déroulante', checkbox: 'Case à cocher', file: 'Fichier',
  email: 'E-mail', phone: 'Téléphone',
};

function OptionsEditor({ options, onChange }: { options: FormFieldOption[]; onChange: (o: FormFieldOption[]) => void }) {
  const set = (i: number, patch: Partial<FormFieldOption>) =>
    onChange(options.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  return (
    <div className="stack" style={{ gap: 8 }}>
      {options.map((o, i) => (
        <div className="row" key={i} style={{ gap: 8 }}>
          <input className="input mono" style={{ maxWidth: 160 }} placeholder="value" value={o.value}
            onChange={(e) => set(i, { value: e.target.value })} />
          <input className="input" placeholder="Libellé FR" value={typeof o.label === 'object' ? (o.label as I18nText).fr ?? '' : String(o.label ?? '')}
            onChange={(e) => set(i, { label: { fr: e.target.value } })} />
          <button type="button" className="btn ghost sm" aria-label="Retirer l’option"
            onClick={() => onChange(options.filter((_, j) => j !== i))}>
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <button type="button" className="btn secondary sm" style={{ alignSelf: 'flex-start' }}
        onClick={() => onChange([...options, { value: '', label: { fr: '' } }])}>
        <Plus size={14} /> Ajouter une option
      </button>
    </div>
  );
}

function FormFieldForm({ mode, initial, busy, error, submit, cancel }: FormCtx<FormFieldDefinition, FormFieldInput>) {
  const [formCode, setFormCode] = useState(initial?.formCode ?? '');
  const [fieldCode, setFieldCode] = useState(initial?.fieldCode ?? '');
  const [labelI18n, setLabelI18n] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(initial?.labelI18n ?? {})) if (v) out[k] = v;
    return out;
  });
  const [fieldType, setFieldType] = useState(initial?.fieldType ?? 'text');
  const [isRequired, setIsRequired] = useState(initial?.isRequired ?? false);
  const [isActive, setIsActive] = useState(initial?.isActive ?? true);
  const [displayOrder, setDisplayOrder] = useState(initial?.displayOrder ?? 0);
  const [options, setOptions] = useState<FormFieldOption[]>(initial?.options ?? []);
  const [rulesJson, setRulesJson] = useState(() =>
    initial?.validationRules && Object.keys(initial.validationRules).length
      ? JSON.stringify(initial.validationRules, null, 2)
      : '',
  );
  const [err, setErr] = useState<string | null>(null);

  const doSubmit = () => {
    if (!formCode.trim()) return setErr('Le code du formulaire est obligatoire.');
    if (!/^[a-z0-9_]+$/.test(fieldCode.trim())) return setErr('Clé du champ : lettres minuscules, chiffres et _ uniquement.');
    if (fieldType === 'select' && options.some((o) => !o.value.trim()))
      return setErr('Chaque option doit avoir une valeur.');
    let validationRules: Record<string, unknown> = {};
    if (rulesJson.trim()) {
      try {
        const parsed = JSON.parse(rulesJson);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
          return setErr('Les règles de validation doivent être un objet JSON.');
        validationRules = parsed;
      } catch {
        return setErr('JSON de règles invalide.');
      }
    }
    submit({
      formCode: formCode.trim(),
      fieldCode: fieldCode.trim(),
      labelI18n,
      fieldType,
      isRequired,
      isActive,
      validationRules,
      options: fieldType === 'select' ? options.filter((o) => o.value.trim()) : [],
      displayOrder: Number(displayOrder) || 0,
    });
  };

  return (
    <>
      {error && <div className="notice warn" style={{ marginBottom: 12 }}>{error}</div>}
      {err && <div className="error-text" style={{ marginBottom: 10 }}>{err}</div>}
      <div className="grid cols-2">
        <div className="field">
          <label>Formulaire (form_code) *</label>
          <input className="input mono" value={formCode} onChange={(e) => setFormCode(e.target.value)} placeholder="ex. transit_request" />
        </div>
        <div className="field">
          <label>Clé du champ (field_code) *</label>
          <input className="input mono" value={fieldCode} onChange={(e) => setFieldCode(e.target.value)} placeholder="ex. goods_description" />
        </div>
      </div>
      <div className="field">
        <label>Libellé traduit</label>
        <I18nEditor value={labelI18n} onChange={setLabelI18n} />
      </div>
      <div className="grid cols-3">
        <div className="field">
          <label>Type</label>
          <select className="select" value={fieldType} onChange={(e) => setFieldType(e.target.value)}>
            {FORM_FIELD_TYPES.map((t) => <option key={t} value={t}>{FIELD_TYPE_LABELS[t] ?? t}</option>)}
          </select>
        </div>
        <div className="field">
          <label>Ordre d’affichage</label>
          <input className="input" type="number" value={displayOrder} onChange={(e) => setDisplayOrder(Number(e.target.value))} />
        </div>
        <div className="field" style={{ justifyContent: 'flex-end' }}>
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" checked={isRequired} onChange={(e) => setIsRequired(e.target.checked)} />
            <span>Obligatoire</span>
          </label>
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
            <span>Actif</span>
          </label>
        </div>
      </div>
      {fieldType === 'select' && (
        <div className="field">
          <label>Options</label>
          <OptionsEditor options={options} onChange={setOptions} />
        </div>
      )}
      <div className="field">
        <label>Règles de validation (JSON, optionnel)</label>
        <textarea className="textarea mono" style={{ minHeight: 70 }} value={rulesJson}
          onChange={(e) => setRulesJson(e.target.value)} placeholder='{"maxLength": 500}' />
        <span className="hint">Objet JSON uniquement — aucune expression exécutable.</span>
      </div>
      <p className="hint">Ces définitions ne modifient pas automatiquement les formulaires existants.</p>
      <FormFooter busy={busy} onCancel={cancel} onSubmit={doSubmit} submitLabel={mode === 'create' ? 'Créer' : 'Enregistrer'} />
    </>
  );
}

export function FormFieldsSection() {
  const [tick, setTick] = useState(0);
  return (
    <CrudSection<FormFieldDefinition, FormFieldInput>
      reloadKey={tick}
      title="Champs des formulaires"
      description="Définitions dynamiques de champs (table form_field_definitions)."
      service={formFieldsAdmin}
      getId={(r) => r.id}
      getLabel={(r) => `${r.formCode}.${r.fieldCode}`}
      searchText={(r) => `${r.formCode} ${r.fieldCode} ${i18nLabel(r.labelI18n)} ${r.fieldType}`}
      emptyText="Aucun champ défini."
      columns={[
        { header: 'Formulaire', render: (r) => <span className="mono">{r.formCode}</span> },
        { header: 'Clé', render: (r) => <span className="mono">{r.fieldCode}</span> },
        { header: 'Libellé', render: (r) => i18nLabel(r.labelI18n, r.fieldCode) },
        { header: 'Type', render: (r) => FIELD_TYPE_LABELS[r.fieldType] ?? r.fieldType },
        { header: 'Requis', render: (r) => (r.isRequired ? 'Oui' : 'Non') },
        { header: 'Ordre', render: (r) => r.displayOrder },
        {
          header: 'Statut',
          render: (r) => (
            <ActiveToggle
              active={r.isActive}
              onToggle={async () => {
                await formFieldsAdmin.update(r.id, {
                  formCode: r.formCode, fieldCode: r.fieldCode, labelI18n: r.labelI18n,
                  fieldType: r.fieldType, isRequired: r.isRequired, isActive: !r.isActive,
                  validationRules: r.validationRules, options: r.options, displayOrder: r.displayOrder,
                });
                setTick((t) => t + 1);
              }}
            />
          ),
        },
      ]}
      renderForm={(ctx) => <FormFieldForm {...ctx} />}
    />
  );
}

// ---------- Notification templates ----------

function NotificationTemplateForm({ mode, initial, busy, error, submit, cancel }: FormCtx<NotificationTemplate, NotificationTemplateInput>) {
  const [code, setCode] = useState(initial?.code ?? '');
  const [locale, setLocale] = useState(initial?.locale ?? 'fr');
  const [title, setTitle] = useState(initial?.title ?? '');
  const [body, setBody] = useState(initial?.body ?? '');
  const [err, setErr] = useState<string | null>(null);

  const doSubmit = () => {
    if (!/^[a-z0-9_.-]+$/.test(code.trim())) return setErr('Code invalide (minuscules, chiffres, _ . -).');
    if (!title.trim()) return setErr('Le titre est obligatoire.');
    if (!body.trim()) return setErr('Le corps du message est obligatoire.');
    submit({ code: code.trim(), locale, title: title.trim(), body: body.trim() });
  };

  return (
    <>
      {error && <div className="notice warn" style={{ marginBottom: 12 }}>{error}</div>}
      {err && <div className="error-text" style={{ marginBottom: 10 }}>{err}</div>}
      <div className="grid cols-2">
        <div className="field">
          <label>Code *</label>
          <input className="input mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ex. transit.offer_received" disabled={mode === 'edit'} />
        </div>
        <div className="field">
          <label>Langue</label>
          <select className="select" value={locale} onChange={(e) => setLocale(e.target.value)} disabled={mode === 'edit'}>
            {LOCALES.map((l) => <option key={l} value={l}>{l.toUpperCase()}</option>)}
          </select>
        </div>
      </div>
      <div className="field">
        <label>Titre *</label>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="field">
        <label>Corps du message *</label>
        <textarea className="textarea" value={body} onChange={(e) => setBody(e.target.value)} />
        <span className="hint">Variables autorisées selon les placeholders exposés par le backend (ex. {'{nom}'}). Enregistrer un modèle n’envoie aucune notification.</span>
      </div>
      <FormFooter busy={busy} onCancel={cancel} onSubmit={doSubmit} submitLabel={mode === 'create' ? 'Créer' : 'Enregistrer'} />
    </>
  );
}

export function NotificationTemplatesSection() {
  return (
    <CrudSection<NotificationTemplate, NotificationTemplateInput>
      title="Modèles de notifications"
      description="Templates (code, locale) → titre/corps (table notification_templates). L’envoi reste géré par /api/notifications."
      service={notificationTemplatesAdmin}
      getId={(r) => `${r.code}|${r.locale}`}
      getLabel={(r) => `${r.code} (${r.locale})`}
      searchText={(r) => `${r.code} ${r.locale} ${r.title} ${r.body}`}
      emptyText="Aucun modèle de notification."
      columns={[
        { header: 'Code', render: (r) => <span className="mono">{r.code}</span> },
        { header: 'Langue', render: (r) => <StatusBadge active label={r.locale.toUpperCase()} /> },
        { header: 'Titre', render: (r) => r.title || '—' },
        { header: 'Aperçu', render: (r) => <span className="muted" style={{ fontSize: '0.85rem' }}>{r.body.slice(0, 80)}{r.body.length > 80 ? '…' : ''}</span> },
      ]}
      renderForm={(ctx) => <NotificationTemplateForm {...ctx} />}
    />
  );
}
