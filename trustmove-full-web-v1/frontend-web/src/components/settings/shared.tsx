import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Info, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { Badge, Empty, Modal, SearchBox, useToast, type Tone } from '../ui';
import { extractErrorMessage, extractStatusCode, isConflict } from '../../api/errors';
import type { CatalogList } from '../../types/admin';
import { i18nLabel } from '../../lib/adminCatalog';

export { i18nLabel };

const PAGE_SIZE = 8;

// ---------- small presentational pieces ----------

export function StatusBadge({ active, label }: { active: boolean; label?: string }) {
  return <Badge tone={active ? 'ok' : 'muted'}>{label ?? (active ? 'Actif' : 'Inactif')}</Badge>;
}

export function ActiveToggle({ active, onToggle, disabled }: { active: boolean; onToggle?: () => void; disabled?: boolean }) {
  if (!onToggle) return <StatusBadge active={active} />;
  return (
    <button
      className="btn ghost sm"
      disabled={disabled}
      onClick={onToggle}
      title={active ? 'Désactiver' : 'Activer'}
    >
      {active ? 'Désactiver' : 'Activer'}
    </button>
  );
}

/** Editor for `*_i18n` jsonb blobs: one input per locale. */
export function I18nEditor({
  value,
  onChange,
  required,
}: {
  value: Record<string, string | undefined>;
  onChange: (v: Record<string, string>) => void;
  required?: boolean;
}) {
  const set = (locale: string, v: string) => {
    const next: Record<string, string> = {};
    for (const [k, val] of Object.entries(value)) if (val) next[k] = val;
    if (v.trim()) next[locale] = v;
    else delete next[locale];
    onChange(next);
  };
  return (
    <div className="grid cols-3" style={{ gap: 10 }}>
      {(['fr', 'ar', 'en'] as const).map((loc) => (
        <div className="field" key={loc} style={{ marginBottom: 0 }}>
          <label>
            {loc.toUpperCase()}
            {required && loc === 'fr' ? ' *' : ''}
          </label>
          <input
            className="input"
            value={value[loc] ?? ''}
            onChange={(e) => set(loc, e.target.value)}
            dir={loc === 'ar' ? 'rtl' : undefined}
          />
        </div>
      ))}
    </div>
  );
}

/** Debounced/blur-committed text input for auto-save settings fields. */
export function AutoField({
  value,
  onCommit,
  validate,
  ...inputProps
}: {
  value: string;
  onCommit: (v: string) => void;
  validate?: (v: string) => string | null;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  const [draft, setDraft] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastCommitted = useRef(value);

  useEffect(() => {
    setDraft(value);
    lastCommitted.current = value;
  }, [value]);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const commit = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const v = draft;
    if (v === lastCommitted.current) return;
    const err = validate?.(v);
    if (err) return; // keep draft, don't commit invalid values
    lastCommitted.current = v;
    onCommit(v);
  }, [draft, onCommit, validate]);

  const schedule = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(commit, 1200);
  };

  return (
    <input
      {...inputProps}
      value={draft}
      onChange={(e) => { setDraft(e.target.value); schedule(); }}
      onBlur={commit}
    />
  );
}

/** Textarea variant of AutoField — commits on blur only. */
export function AutoArea({
  value,
  onCommit,
  ...textareaProps
}: {
  value: string;
  onCommit: (v: string) => void;
} & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <textarea
      {...textareaProps}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => { if (draft !== value) onCommit(draft); }}
    />
  );
}

// ---------- generic CRUD section ----------

export interface CrudColumn<T> {
  header: string;
  render: (row: T) => ReactNode;
}

export interface CrudService<T, TInput> {
  list: () => Promise<CatalogList<T>>;
  create: (input: TInput) => Promise<unknown>;
  update: (id: string | number, input: TInput) => Promise<unknown>;
  remove: (id: string | number) => Promise<unknown>;
}

export interface FormCtx<T, TInput> {
  mode: 'create' | 'edit';
  initial: T | null;
  busy: boolean;
  error: string | null;
  submit: (input: TInput) => void;
  cancel: () => void;
}

interface CrudSectionProps<T, TInput> {
  title: string;
  description?: string;
  service: CrudService<T, TInput>;
  getId: (row: T) => string | number;
  getLabel?: (row: T) => string;
  columns: CrudColumn<T>[];
  searchText?: (row: T) => string;
  renderForm: (ctx: FormCtx<T, TInput>) => ReactNode;
  emptyText: string;
  /** Extra toolbar controls (e.g. region filter for locations). */
  toolbar?: ReactNode;
  /** Reload trigger — bump to refetch (e.g. after a parent-level change). */
  reloadKey?: unknown;
}

export function CrudSection<T, TInput>({
  title,
  description,
  service,
  getId,
  getLabel,
  columns,
  searchText,
  renderForm,
  emptyText,
  toolbar,
  reloadKey,
}: CrudSectionProps<T, TInput>) {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<T[]>([]);
  const [managed, setManaged] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [modal, setModal] = useState<'create' | 'edit' | null>(null);
  const [editing, setEditing] = useState<T | null>(null);
  const [deleting, setDeleting] = useState<T | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await service.list();
      setRows(res.rows);
      setManaged(res.managed);
    } catch (e) {
      setError(extractErrorMessage(e, 'Impossible de charger les données.'));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service]);

  useEffect(() => { void load(); }, [load, reloadKey]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q || !searchText) return rows;
    return rows.filter((r) => searchText(r).toLowerCase().includes(q));
  }, [rows, search, searchText]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  const openCreate = () => { setEditing(null); setFormError(null); setModal('create'); };
  const openEdit = (row: T) => { setEditing(row); setFormError(null); setModal('edit'); };

  const handleSubmit = async (input: TInput) => {
    if (busy) return;
    setBusy(true);
    setFormError(null);
    try {
      if (modal === 'create') await service.create(input);
      else if (editing) await service.update(getId(editing), input);
      toast.show(modal === 'create' ? `${title} créé.` : `${title} mis à jour.`);
      setModal(null);
      setEditing(null);
      await load();
    } catch (e) {
      const status = extractStatusCode(e);
      setFormError(
        status === 409
          ? 'Conflit : cet enregistrement existe déjà ou est utilisé.'
          : extractErrorMessage(e, 'Échec de l’enregistrement.'),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleting || busy) return;
    setBusy(true);
    setDeleteError(null);
    try {
      await service.remove(getId(deleting));
      toast.show(`${getLabel ? getLabel(deleting) : title} supprimé.`);
      setDeleting(null);
      await load();
    } catch (e) {
      setDeleteError(
        isConflict(e)
          ? 'Suppression impossible : cet élément est utilisé par d’autres enregistrements. Désactivez-le plutôt.'
          : extractErrorMessage(e, 'Échec de la suppression.'),
      );
    } finally {
      setBusy(false);
    }
  };

  const canMutate = managed && !loading && !error;

  return (
    <div className="card">
      <div className="row between" style={{ marginBottom: 4 }}>
        <div>
          <h3 style={{ marginBottom: 2 }}>{title}</h3>
          {description && <p className="hint" style={{ margin: 0 }}>{description}</p>}
        </div>
        {canMutate && (
          <button className="btn sm" onClick={openCreate}>
            <Plus size={15} /> Ajouter
          </button>
        )}
      </div>

      {!managed && (
        <div className="notice info" style={{ margin: '10px 0' }}>
          <Info size={16} style={{ flex: 'none', marginTop: 2 }} />
          <span>
            Lecture seule : l’API d’administration <code>/admin</code> n’est pas encore déployée.
            Les éléments actifs sont affichés depuis les données de référence ; la création,
            modification et suppression seront activées automatiquement.
          </span>
        </div>
      )}

      <div className="row" style={{ margin: '12px 0' }}>
        {searchText && (
          <SearchBox value={search} onChange={(v) => { setSearch(v); setPage(0); }} placeholder="Rechercher…" />
        )}
        {toolbar}
        <span className="hint" style={{ marginLeft: 'auto' }}>{filtered.length} élément(s)</span>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: 32 }} className="muted">
          <Loader2 size={20} className="spin" /> Chargement…
        </div>
      ) : error ? (
        <div className="notice warn" style={{ marginTop: 8 }}>
          <span>{error}</span>
          <button className="btn ghost sm" style={{ marginLeft: 'auto' }} onClick={() => void load()}>Réessayer</button>
        </div>
      ) : pageRows.length === 0 ? (
        <div>
          <Empty text={search ? 'Aucun résultat pour cette recherche.' : emptyText} />
          {!search && canMutate && (
            <p className="hint" style={{ textAlign: 'center' }}>
              Utilisez le bouton « Ajouter » pour créer le premier élément.
            </p>
          )}
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>{columns.map((c, i) => <th key={i}>{c.header}</th>)}</tr>
            </thead>
            <tbody>
              {pageRows.map((row) => {
                const id = getId(row);
                return (
                  <tr key={id}>
                    {columns.map((c, i) => <td key={i}>{c.render(row)}</td>)}
                    {canMutate && (
                      <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                        <div className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
                          <button className="btn ghost sm" onClick={() => openEdit(row)} aria-label="Modifier">
                            <Pencil size={14} /> Modifier
                          </button>
                          <button className="btn danger sm" onClick={() => { setDeleteError(null); setDeleting(row); }} aria-label="Supprimer">
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {!loading && !error && filtered.length > PAGE_SIZE && (
        <div className="row between" style={{ marginTop: 12 }}>
          <button className="btn ghost sm" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
            ← Précédent
          </button>
          <span className="hint">Page {safePage + 1} / {totalPages}</span>
          <button className="btn ghost sm" disabled={safePage >= totalPages - 1} onClick={() => setPage(safePage + 1)}>
            Suivant →
          </button>
        </div>
      )}

      {modal && (
        <Modal
          title={modal === 'create' ? `Nouveau — ${title}` : `Modifier — ${title}`}
          onClose={() => { if (!busy) { setModal(null); setEditing(null); } }}
          maxWidth="640px"
        >
          {renderForm({
            mode: modal,
            initial: editing,
            busy,
            error: formError,
            submit: (input) => void handleSubmit(input),
            cancel: () => { if (!busy) { setModal(null); setEditing(null); } },
          })}
        </Modal>
      )}

      {deleting && (
        <Modal title="Confirmer la suppression" onClose={() => { if (!busy) setDeleting(null); }}>
          <p className="text-2" style={{ marginBottom: 12 }}>
            Supprimer {getLabel ? getLabel(deleting) : 'cet élément'} ? Cette action peut être
            bloquée si l’élément est déjà utilisé.
          </p>
          {deleteError && <div className="notice warn" style={{ marginBottom: 12 }}>{deleteError}</div>}
          <div className="actions">
            <button className="btn ghost" disabled={busy} onClick={() => setDeleting(null)}>Annuler</button>
            <button className="btn danger" disabled={busy} onClick={() => void handleDelete()}>
              {busy ? <Loader2 size={15} className="spin" /> : 'Supprimer'}
            </button>
          </div>
        </Modal>
      )}

      {toast.node}
    </div>
  );
}

export type { Tone };

/** Standard dialog footer: cancel + submit with busy spinner. */
export function FormFooter({ busy, submitLabel = 'Enregistrer', onCancel, onSubmit, disabled }: {
  busy: boolean;
  submitLabel?: string;
  onCancel: () => void;
  onSubmit: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="actions">
      <button type="button" className="btn ghost" disabled={busy} onClick={onCancel}>Annuler</button>
      <button type="button" className="btn" disabled={busy || disabled} onClick={onSubmit}>
        {busy ? <Loader2 size={15} className="spin" /> : submitLabel}
      </button>
    </div>
  );
}


