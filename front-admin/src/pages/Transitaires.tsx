import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Download, Eye, FileText, Loader2 } from 'lucide-react';
import {
  Badge,
  DecisionModal,
  Empty,
  KV,
  Modal,
  PageHead,
  SearchBox,
  Tabs,
  VerifBadge,
  useToast,
} from '../components/ui';
import { displayText, fmtDate, fmtDateTime, fmtSize, joinLabels, missingText } from '../lib/derive';
import { adminService } from '../services/admin.service';
import { userService } from '../services/user.service';
import type { DocumentResponse } from '../api/api.types';
import { DocumentPreview } from '../components/DocumentPreview';
import {
  DOCUMENT_STATUS_LABELS,
  REQUIRED_DOCUMENT_CATEGORIES,
  allowedDocumentDecisions,
  buildProviderChecklist,
  getDocumentCategoryLabel,
  getDocumentStatus,
  isPreviewableMimeType,
  normalizeDocumentRequirements,
  normalizeDocumentResponse,
  selectLatestDocuments,
  uploadedProviderCategories,
  type DocRequirement,
  type DocumentStatus,
} from '../lib/documents';
import { documentService } from '../services/document.service';
import { useStore } from '../store/store';

import { fetchAuthorizedDocumentBlob, triggerBlobDownload, triggerUrlDownload } from '../lib/documentFile';

export function TransitairesList() {
  const [q, setQ] = useState('');
  const [f, setF] = useState<'all' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED'>('PENDING');
  const nav = useNavigate();
  const [loading, setLoading] = useState(true);
  const [users, setUsers] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);

  const statuses = [
    { id: 'PENDING' as const, label: 'En attente' },
    { id: 'APPROVED' as const, label: 'Approuvés' },
    { id: 'REJECTED' as const, label: 'Refusés' },
    { id: 'SUSPENDED' as const, label: 'Suspendus' },
    { id: 'all' as const, label: 'Tous' },
  ];

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      setLoading(true);
      try {
        const data = await userService.list();
        const pros = data.filter((u: any) => u.role === 'TRANSITAIRE' && u.providerProfile);
        if (mounted) setUsers(pros);
      } catch (e: any) {
        setError(e.message || 'Impossible de charger les transitaires.');
      } finally {
        setLoading(false);
      }
    };
    load();
    return () => { mounted = false; };
  }, []);

  const count = (v: string) =>
    users.filter((u: any) => u.providerProfile?.verification_status === v).length;

  const list = users.filter(
    (u: any) =>
      (f === 'all' || u.providerProfile?.verification_status === f) &&
      `${displayText(u.fullName) ?? displayText(u.name) ?? ''} ${displayText(u.providerProfile?.trade_name) ?? ''} ${displayText(u.email) ?? ''}`
        .toLowerCase()
        .includes(q.toLowerCase()),
  );

  if (loading) {
    return (
      <>
        <PageHead title="Transitaires" sub="Chargement…" />
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          Chargement des transitaires…
        </div>
      </>
    );
  }

  if (error) {
    return (
      <>
        <PageHead title="Transitaires" sub="Demandes d'inscription, documents et décisions de vérification" />
        <div className="card notice warn" style={{ padding: 24 }}>{error}</div>
      </>
    );
  }

  return (
    <>
      <PageHead
        title="Transitaires"
        sub="Demandes d'inscription, documents et décisions de vérification"
        right={<SearchBox value={q} onChange={setQ} placeholder="Société, nom, e-mail…" />}
      />
      <Tabs
        value={f}
        onChange={setF}
        items={statuses.map((s) => ({
          id: s.id,
          label: s.label,
          count: s.id === 'all' ? users.length : count(s.id),
        }))}
      />
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Société</th>
              <th>Responsable</th>
              <th>Zones</th>
              <th>Documents</th>
              <th>Inscrit le</th>
              <th>Dernière décision</th>
              <th>État</th>
            </tr>
          </thead>
          <tbody>
            {list.map((u: any) => {
              const p = u.providerProfile;
              return (
                <tr
                  key={u.id}
                  className="click"
                  tabIndex={0}
                  onClick={() => nav(`/admin/transitaires/${u.id}`)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      nav(`/admin/transitaires/${u.id}`);
                    }
                  }}
                >
                  <td>
                    <b>{displayText(p?.trade_name) ?? displayText(u.fullName) ?? displayText(u.name) ?? 'Non renseigné'}</b>
                  </td>
                  <td>
                    {displayText(u.fullName) ?? displayText(u.name) ?? 'Non renseigné'}
                    <div className="muted">{missingText(u.email)}</div>
                  </td>
                  <td>{joinLabels(p?.zones) ?? '—'}</td>
                  <td>{(p?.documents ?? []).length}/{REQUIRED_DOCUMENT_CATEGORIES.length}</td>
                  <td>{fmtDate(displayText(u.created_at) ?? displayText(u.createdAt))}</td>
                  <td>
                    {p?.decided_at ? (
                      <> {fmtDate(displayText(p.decided_at))} <div className="muted">{displayText(p.decided_by) ?? '—'}</div> </>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td><VerifBadge v={(p?.verification_status ?? 'pending') as any} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {list.length === 0 && <Empty text="Aucun transitaire dans cette catégorie." />}
      </div>
    </>
  );
}

type Action = 'approve' | 'reject' | 'incomplete' | 'suspend' | 'reactivate' | 'reopen';

const DOC_STATUS_TONE: Record<DocumentStatus, 'ok' | 'warn' | 'danger' | 'blue' | 'muted'> = {
  missing: 'danger',
  pending: 'warn',
  approved: 'ok',
  rejected: 'danger',
  expired: 'muted',
};

/**
 * Status-aware document verification actions.
 * Only meaningful transitions are shown — e.g. "Remettre en attente" never
 * appears while the document is already pending.
 */
function DocVerifyActions({
  status,
  onDecide,
}: {
  status: DocumentStatus;
  onDecide: (decision: 'validate' | 'reject' | 'reset') => void;
}) {
  const decisions = allowedDocumentDecisions(status);
  return (
    <>
      {decisions.includes('validate') && (
        <button className="btn ok sm" onClick={() => onDecide('validate')}>
          Approuver
        </button>
      )}
      {decisions.includes('reject') && (
        <button className="btn danger sm" onClick={() => onDecide('reject')}>
          Rejeter
        </button>
      )}
      {decisions.includes('reset') && (
        <button className="btn ghost sm" onClick={() => onDecide('reset')}>
          Remettre en attente
        </button>
      )}
    </>
  );
}

const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export function TransitaireDetail() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const { hasRole } = useStore();
  // PATCH /documents/:id/verify requires admin:documents:verify, which the
  // backend grants to SUPER_ADMIN only — hide the per-document decision
  // buttons for other admin roles instead of letting them hit a 403.
  const canVerifyDocuments = hasRole('SUPER_ADMIN');

  const [action, setAction] = useState<Action | null>(null);
  const [docLoading, setDocLoading] = useState<Record<string, boolean>>({});
  const [docError, setDocError] = useState<Record<string, string>>({});
  const [previewDoc, setPreviewDoc] = useState<{ doc: DocumentResponse | null; category: string } | null>(null);
  const [docAction, setDocAction] = useState<{ doc: DocumentResponse; category: string; decision: 'validate' | 'reject' | 'reset' } | null>(null);
  const [docActionBusy, setDocActionBusy] = useState(false);
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [retryCount, setRetryCount] = useState(0);
  const [u, setU] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [adminDocs, setAdminDocs] = useState<DocumentResponse[] | null>(null);
  const [requirements, setRequirements] = useState<DocRequirement[] | null>(null);
  const mountedRef = useRef(true);

  const MAX_RETRIES = 3;

  const loadData = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    try {
      if (!id) {
        if (mountedRef.current) setError('Identifiant du transitaire manquant.');
        return;
      }
      if (!UUID_REGEX.test(id)) {
        if (mountedRef.current) setError('Identifiant de transitaire invalide.');
        return;
      }
      const user = await userService.byId(id);
      if (mountedRef.current) setU(user);

      // Authoritative provider document list + requirements matrix (admin endpoints).
      const profileId = (user as any)?.providerProfile?.id;
      if (profileId) {
        const [docsRes, reqRes] = await Promise.allSettled([
          adminService.providerDocuments(profileId),
          adminService.providerDocumentRequirements(profileId),
        ]);
        if (mountedRef.current) {
          setAdminDocs(
            docsRes.status === 'fulfilled'
              ? (docsRes.value as unknown[])
                  .map((d) => normalizeDocumentResponse(d))
                  .filter((d): d is DocumentResponse => d !== null)
              : null,
          );
          setRequirements(reqRes.status === 'fulfilled' ? normalizeDocumentRequirements(reqRes.value) : null);
        }
      } else if (mountedRef.current) {
        setAdminDocs(null);
        setRequirements(null);
      }
    } catch (e: any) {
      if (mountedRef.current) {
        const status = e?.statusCode;
        if (status === 500 && retryCount < MAX_RETRIES) {
          // Automatic retry with exponential backoff for transient server errors
          const delay = Math.pow(2, retryCount) * 1000;
          setRetryCount((prev) => prev + 1);
          setTimeout(() => {
            if (mountedRef.current) loadData({ silent: true });
          }, delay);
          return;
        }
        setError(
          status === 404
            ? 'Transitaire introuvable.'
            : status === 403
              ? 'Vous n\'avez pas accès à ce dossier.'
              : status === 400
                ? 'Identifiant invalide.'
                : status === 500
                  ? 'Erreur serveur. Veuillez réessayer.'
                  : 'Impossible de charger les informations de cet utilisateur.',
        );
      }
    } finally {
      if (mountedRef.current && !opts?.silent) setLoading(false);
    }
  }, [id, retryCount]);

  const handleRetry = () => {
    setError(null);
    setRetryCount(0);
    loadData();
  };

  useEffect(() => {
    mountedRef.current = true;
    loadData();
    return () => { mountedRef.current = false; };
  }, [id, loadData]);

  if (loading) {
    return (
      <>
        <PageHead title="Transitaire" sub="Chargement…" />
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          Chargement du dossier…
        </div>
      </>
    );
  }

  if (error || !u?.providerProfile) {
    return (
      <>
        <Link to="/transitaires" className="row" style={{ marginBottom: 12 }}>
          <ArrowLeft size={16} /> Retour aux transitaires
        </Link>
        <PageHead title="Transitaire" sub={error || 'Transitaire introuvable.'} />
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          {error || 'Aucun dossier professionnel trouvé.'}
          <div style={{ marginTop: 16 }}>
            <button
              className="btn secondary sm"
              onClick={handleRetry}
              disabled={loading}
            >
              Réessayer
            </button>
          </div>
        </div>
      </>
    );
  }

  const p = u.providerProfile;
  const history: { id: string; action: string; reason?: string; adminName: string; at: string }[] = [];
  const v = p.verification_status;

  // Safe display values — never render "undefined" or "[object Object]".
  const personName =
    displayText(u.fullName) ??
    displayText(u.name) ??
    ([displayText(u.firstName), displayText(u.lastName)].filter(Boolean).join(' ') || null);
  const displayPerson = personName ?? 'Non renseigné';
  const pageTitle = displayText(p.trade_name) ?? personName ?? 'Transitaire';
  const createdIso =
    displayText(u.created_at) ?? displayText(u.createdAt) ??
    displayText(p.created_at) ?? displayText(p.createdAt);
  const accountStatusKey = String(u.status ?? '').toUpperCase();
  const accountStatusLabel: Record<string, string> = {
    ACTIVE: 'Actif',
    SUSPENDED: 'Suspendu',
    DISABLED: 'Désactivé',
    PENDING_VERIFICATION: 'Vérification en cours',
  };

  const run = async (a: Action, reason?: string) => {
    if (decisionBusy || !u) return;
    setDecisionBusy(true);
    try {
      if (a === 'suspend') {
        // Account suspension is a users.status transition (SUPER_ADMIN only
        // backend-side), NOT a provider verification decision — the
        // verification endpoint only accepts APPROVED|REJECTED|PENDING.
        await userService.updateStatus(u.id, 'SUSPENDED');
      } else {
        const statusMap: Record<Exclude<Action, 'suspend'>, 'APPROVED' | 'REJECTED' | 'PENDING'> = {
          approve: 'APPROVED',
          reject: 'REJECTED',
          incomplete: 'PENDING',
          reactivate: 'APPROVED',
          reopen: 'PENDING',
        };
        await adminService.decideProviderVerification({
          userId: u.id,
          status: statusMap[a],
          reason: a === 'reject' || a === 'incomplete' ? reason : undefined,
        });
      }
      toast.show('Décision enregistrée.');
      setAction(null);
      await loadData({ silent: true });
    } catch (e: any) {
      toast.show(e.message || 'Échec de la décision.', true);
      setAction(null);
    } finally {
      setDecisionBusy(false);
    }
  };

  // Prefer the dedicated admin documents endpoint; fall back to the docs
  // embedded in the user payload when the endpoint is unavailable.
  const providerDocs: DocumentResponse[] =
    adminDocs ??
    (Array.isArray(p.documents) ? p.documents : [])
      .map((d: unknown) => normalizeDocumentResponse(d))
      .filter((d: DocumentResponse | null): d is DocumentResponse => d !== null);

  // Latest document per category — never an arbitrary/older record.
  const latestDocsByCategory = selectLatestDocuments(providerDocs);

  const findDoc = (category: string): DocumentResponse | undefined =>
    latestDocsByCategory.get(category);

  const handleView = (category: string) => {
    setDocError(prev => ({ ...prev, [category]: '' }));
    setPreviewDoc({ doc: findDoc(category) ?? null, category });
  };

  const handleDownload = async (category: string) => {
    const doc = findDoc(category);
    if (!doc) return;
    if (docLoading[category]) return;

    setDocLoading(prev => ({ ...prev, [category]: true }));
    setDocError(prev => ({ ...prev, [category]: '' }));
    try {
      const { download, blob } = await fetchAuthorizedDocumentBlob(doc.id);
      const fileName = download.fileName || doc.originalName;
      if (blob) {
        triggerBlobDownload(blob, fileName, blob.type || download.mimeType || doc.mimeType);
      } else {
        triggerUrlDownload(download.url, fileName);
      }
      toast.show('Téléchargement démarré.');
    } catch (e: any) {
      const status = e.statusCode;
      let msg: string;
      if (status === 401) msg = 'Session expirée. Veuillez vous reconnecter.';
      else if (status === 403) msg = 'Accès non autorisé.';
      else if (status === 404) msg = 'Fichier introuvable.';
      else if (status === 410) msg = 'Lien expiré. Réessayez.';
      else msg = e.message || 'Échec du téléchargement.';
      setDocError(prev => ({ ...prev, [category]: msg }));
      toast.show(msg, true);
    } finally {
      setDocLoading(prev => ({ ...prev, [category]: false }));
    }
  };

  const runDocDecision = async (reason: string) => {
    if (!docAction || !u || docActionBusy) return;
    const trimmed = reason.trim();
    if (docAction.decision === 'reject' && !trimmed) return;
    setDocActionBusy(true);
    try {
      // Per-document verification — targets the exact document row, not the category.
      const verifyStatus =
        docAction.decision === 'validate' ? 'approved' : docAction.decision === 'reject' ? 'rejected' : 'pending';
      await documentService.verify(docAction.doc.id, {
        status: verifyStatus,
        reason: trimmed || undefined,
      });
      const patched: DocumentResponse = {
        ...docAction.doc,
        isValid: verifyStatus === 'approved',
        status: verifyStatus,
        rejectionReason: docAction.decision === 'reject' ? trimmed || null : null,
      };
      toast.show(
        docAction.decision === 'validate'
          ? 'Document approuvé.'
          : docAction.decision === 'reject'
            ? 'Document rejeté.'
            : 'Document remis en attente.',
      );
      setDocAction(null);
      setPreviewDoc((prev) =>
        prev && prev.category === docAction.category ? { ...prev, doc: patched } : prev,
      );
      // Silent refresh: cache was invalidated by documentService.verify.
      await loadData({ silent: true });
    } catch (e: any) {
      toast.show(e.message || 'Échec de la décision.', true);
    } finally {
      setDocActionBusy(false);
    }
  };

  const meta: Record<Action, { title: string; desc: string; label: string; reason: boolean; danger?: boolean }> = {
    approve: { title: 'Approuver ce compte', desc: 'Le transitaire pourra recevoir des demandes et envoyer des offres.', label: 'Approuver', reason: false },
    reject: { title: 'Refuser ce compte', desc: 'Le motif est affiché au transitaire.', label: 'Refuser', reason: true, danger: true },
    incomplete: { title: 'Demander des documents / informations', desc: 'Précisez ce qui manque ; le transitaire pourra compléter son dossier.', label: 'Envoyer la demande', reason: true },
    suspend: { title: 'Suspendre ce compte', desc: 'Suspension justifiée : le transitaire ne pourra plus envoyer d\'offres.', label: 'Suspendre', reason: true, danger: true },
    reactivate: { title: 'Réactiver ce compte', desc: 'Le compte redevient approuvé.', label: 'Réactiver', reason: false },
    reopen: { title: 'Rouvrir pour révision', desc: 'Le dossier repasse en attente de révision.', label: 'Rouvrir', reason: false },
  };

  // Checklist = the backend requirements matrix (source of truth) plus extra
  // categories actually uploaded by this provider, minus codes that belong to
  // request/offer/execution workflows. null requirements → API failure →
  // error state, never a hardcoded fallback list.
  const checklist = buildProviderChecklist(
    requirements,
    providerDocs.map((d) => d.category),
  );

  // "Documents professionnels" shows ONLY actually uploaded files — one card
  // per category that has a document record. Missing requirements never
  // generate placeholder cards here; they remain visible (and blocking) in
  // the "Exigences documentaires" matrix below. Ordering follows the
  // requirements matrix when available so required docs appear first.
  const uploadedCategories = uploadedProviderCategories(providerDocs);
  const docCategories =
    checklist.status === 'ok'
      ? [
          ...checklist.categories.filter((c) => uploadedCategories.includes(c)),
          ...uploadedCategories.filter((c) => !checklist.categories.includes(c)),
        ]
      : uploadedCategories;

  // Required requirements not yet approved — mirrors the backend approval gate.
  const blockingRequirements = (requirements ?? []).filter(
    (r) => r.required && r.status !== 'approved',
  );
  const blockingLabel = (r: DocRequirement) =>
    `${r.name || getDocumentCategoryLabel(r.code)} (${
      DOCUMENT_STATUS_LABELS[r.status] ?? r.status
    })`;

  return (
    <>
      <Link to="/transitaires" className="row" style={{ marginBottom: 12 }}>
        <ArrowLeft size={16} /> Retour aux transitaires
      </Link>
      <PageHead
        title={pageTitle}
        sub={`${displayPerson} · ${createdIso ? `inscrit le ${fmtDate(createdIso)}` : 'date d\'inscription inconnue'}`}
        right={<VerifBadge v={(v ?? 'pending') as any} />}
      />

      <div className="grid cols-2">
        <div className="card">
          <h3>Informations du compte</h3>
          <KV k="Responsable">{displayPerson}</KV>
          <KV k="Téléphone">{missingText(u.phone)}</KV>
          <KV k="E-mail">{missingText(u.email)}</KV>
          <KV k="Opérations">{joinLabels(p.operations, ' · ') ?? 'Non renseigné'}</KV>
          <KV k="Services">{joinLabels(p.services) ?? 'Non renseigné'}</KV>
          <KV k="Zones d'intervention">{joinLabels(p.zones) ?? 'Non renseigné'}</KV>
          <KV k="Compte">
            <Badge tone={accountStatusKey === 'ACTIVE' ? 'ok' : 'danger'}>
              {accountStatusLabel[accountStatusKey] ?? missingText(u.status)}
            </Badge>
          </KV>
          {displayText(p.verification_reason) && (
            <KV k="Motif affiché">{displayText(p.verification_reason)}</KV>
          )}
          <KV k="Dernière décision">
            {p.decided_at
              ? `${fmtDateTime(p.decided_at)} — ${displayText(p.decided_by) ?? '—'}`
              : '—'}
          </KV>
        </div>

        <div className="card">
          <h3>Documents professionnels</h3>
          {checklist.status === 'error' && (
            <div className="notice warn" style={{ marginBottom: 12 }}>
              Impossible de charger les exigences documentaires du transitaire. Réessayez plus tard.
            </div>
          )}
          {docCategories.length === 0 ? (
            <div className="muted">Aucun document téléversé.</div>
          ) : (
          <div className="stack">
            {docCategories.map((category) => {
              const doc = latestDocsByCategory.get(category);
              if (!doc) return null;
              const isLoading = docLoading[category] === true;
              const err = docError[category];
              const isRequired =
                checklist.status === 'ok' && checklist.requiredByCategory.get(category) === true;
              const label = getDocumentCategoryLabel(category);
              const canPreview = isPreviewableMimeType(doc.mimeType);

              return (
                <div
                  className="docitem clickable"
                  key={doc.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleView(category)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleView(category);
                    }
                  }}
                >
                  <div className="docitem-head">
                    <div className="docitem-name">{label}</div>
                    <div className="docitem-badges">
                      {isRequired && <Badge tone="danger">Requis</Badge>}
                      <Badge tone={DOC_STATUS_TONE[getDocumentStatus(doc)]}>
                        {DOCUMENT_STATUS_LABELS[getDocumentStatus(doc)]}
                      </Badge>
                    </div>
                  </div>
                  <div className="docitem-file">
                    <FileText size={18} />
                    <span className="docitem-filename">{doc.originalName}</span>
                  </div>
                  <div className="docitem-meta">
                    {fmtSize(doc.size)} · {doc.mimeType} · {fmtDate(doc.createdAt || doc.uploadedAt)}
                  </div>
                  {doc.rejectionReason && (
                    <div className="docitem-meta" style={{ color: 'var(--danger)' }}>
                      Motif : {doc.rejectionReason}
                    </div>
                  )}
                  <div className="docitem-actions">
                    {isLoading ? (
                      <Loader2 size={16} className="spin" />
                    ) : (
                      <>
                        {canPreview && (
                          <button
                            className="btn secondary sm"
                            onClick={(e) => { e.stopPropagation(); handleView(category); }}
                            aria-label={`Aperçu de ${label}`}
                            title="Aperçu"
                          >
                            <Eye size={14} /> Aperçu
                          </button>
                        )}
                        <button
                          className="btn secondary sm"
                          onClick={(e) => { e.stopPropagation(); void handleDownload(category); }}
                          aria-label={`Télécharger ${label}`}
                          title="Télécharger"
                        >
                          <Download size={14} /> Télécharger
                        </button>
                      </>
                    )}
                  </div>
                  {err && <div className="notice warn" style={{ fontSize: '0.85rem' }}>{err}</div>}
                </div>
              );
            })}
          </div>
          )}
        </div>
      </div>

      

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Décision</h3>
        
        <div className="row">
          {(v === 'PENDING' || v === 'REJECTED') && (
            <>
              <button
                className="btn ok"
                onClick={() => setAction('approve')}
              >
                Approuver
              </button>
              <button className="btn secondary" onClick={() => setAction('incomplete')}>Demander des documents</button>
              <button className="btn danger" onClick={() => setAction('reject')}>Refuser</button>
            </>
          )}
          {v === 'APPROVED' && <button className="btn danger" onClick={() => setAction('suspend')}>Suspendre</button>}
          {v === 'SUSPENDED' && <button className="btn ok" onClick={() => setAction('reactivate')}>Réactiver</button>}
        </div>
        {blockingRequirements.length > 0 && (v === 'PENDING' || v === 'REJECTED') && (
          <div className="notice warn" style={{ marginTop: 10 }}>
            <div>
              Attention : {blockingRequirements.length} document
              {blockingRequirements.length > 1 ? 's' : ''} requis ne sont pas
              encore approuvé{blockingRequirements.length > 1 ? 's' : ''} —{' '}
              {blockingRequirements.map(blockingLabel).join(', ')}.
            </div>
            <div className="hint" style={{ marginTop: 6 }}>
              L'approbation du compte reste possible ; ces documents
              conserveront leur statut actuel et pourront être vérifiés
              séparément.
            </div>
          </div>
        )}
        <p className="hint" style={{ marginTop: 10 }}>
          Chaque décision enregistre la date et le nom du responsable. Refus, demande de documents et suspension exigent un motif.
          L'approbation du compte est possible même si des documents requis ne sont pas encore vérifiés.
        </p>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Historique des décisions</h3>
        {history.length === 0 && <p className="muted">Aucune décision enregistrée.</p>}
        <div className="stack">
          {history.map((a) => (
            <div key={a.id} className="row between">
              <span><b>{a.action}</b>{a.reason && <span className="muted"> · « {a.reason} »</span>}<span className="muted"> · {a.adminName}</span></span>
              <span className="muted">{fmtDateTime(a.at)}</span>
            </div>
          ))}
        </div>
      </div>

      {action && (
        <DecisionModal
          title={meta[action].title}
          description={meta[action].desc}
          confirmLabel={meta[action].label}
          reasonRequired={meta[action].reason}
          danger={meta[action].danger}
          busy={decisionBusy}
          onClose={() => setAction(null)}
          onConfirm={(r) => run(action, r)}
        />
      )}
      {previewDoc && (
        <Modal
          title="Aperçu du document"
          onClose={() => setPreviewDoc(null)}
          maxWidth="960px"
        >
          <DocumentPreview
            key={`${previewDoc.category}-${previewDoc.doc?.id ?? 'missing'}`}
            doc={previewDoc.doc}
            categoryLabel={getDocumentCategoryLabel(previewDoc.category)}
            providerName={pageTitle === 'Transitaire' ? displayPerson : pageTitle}
            onDownload={previewDoc.doc ? () => handleDownload(previewDoc.category) : undefined}
            actions={
              previewDoc.doc && canVerifyDocuments ? (
                <DocVerifyActions
                  status={getDocumentStatus(previewDoc.doc)}
                  onDecide={(decision) =>
                    previewDoc.doc &&
                    setDocAction({ doc: previewDoc.doc, category: previewDoc.category, decision })
                  }
                />
              ) : undefined
            }
          />
        </Modal>
      )}
      {docAction && (
        <DecisionModal
          title={
            docAction.decision === 'validate'
              ? 'Approuver ce document'
              : docAction.decision === 'reject'
                ? 'Rejeter ce document'
                : 'Remettre ce document en attente'
          }
          description={
            docAction.decision === 'validate'
              ? `Le document « ${docAction.doc.originalName} » (${getDocumentCategoryLabel(docAction.category)}) sera marqué comme approuvé.`
              : docAction.decision === 'reject'
                ? `Le document « ${docAction.doc.originalName} » (${getDocumentCategoryLabel(docAction.category)}) sera rejeté. Le motif est transmis au transitaire.`
                : `Le document « ${docAction.doc.originalName} » (${getDocumentCategoryLabel(docAction.category)}) repassera en attente de vérification.`
          }
          confirmLabel={
            docAction.decision === 'validate' ? 'Approuver' : docAction.decision === 'reject' ? 'Rejeter' : 'Remettre en attente'
          }
          reasonRequired={docAction.decision === 'reject'}
          danger={docAction.decision === 'reject'}
          busy={docActionBusy}
          onClose={() => setDocAction(null)}
          onConfirm={(r) => void runDocDecision(r)}
        />
      )}
      {toast.node}
    </>
  );
}