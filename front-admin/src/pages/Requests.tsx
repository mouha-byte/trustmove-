import { useState, useEffect } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, Download, Eye, FileText, Loader2, Lock } from 'lucide-react';
import {
  Badge,
  Empty,
  KV,
  Modal,
  OfferBadge,
  PageHead,
  RequestBadge,
  SearchBox,
  Tabs,
  useToast,
} from '../components/ui';
import {
  computeFee,
  currentStep,
  doneCount,
  fmtDate,
  fmtDateTime,
  fmtMoney,
  fmtSize,
  offerState,
  requestState,
} from '../lib/derive';
import { useStore } from '../store/store';
import { DocumentPreview } from '../components/DocumentPreview';
import { getDocumentCategoryLabel, normalizeDocumentResponse } from '../lib/documents';
import { fetchAuthorizedDocumentBlob, triggerBlobDownload, triggerUrlDownload } from '../lib/documentFile';
import type { DocumentResponse } from '../api/api.types';
import { PLACE_LABEL, STEP_NAMES, STEP_STATUS_LABEL } from '../lib/labels';
import { transitService } from '../services/transit.service';
import { offerService } from '../services/offer.service';
import { paymentService } from '../services/payment.service';
import type { RequestState } from '../types';

export function RequestsList() {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [f, setF] = useState<'all' | RequestState>('all');
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<{ r: any; state: RequestState; client: any; offerCount: number }[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      setLoading(true);
      try {
        const [transits, offers] = await Promise.all([transitService.list(), offerService.list()]);
        if (!mounted) return;
        const data = transits.map((r: any) => ({
          r,
          state: requestState(r, offers.filter((o: any) => o.requestId === r.id)),
          client: { name: r.client_name || 'Client', email: r.client_email || '' },
          offerCount: offers.filter((o: any) => o.requestId === r.id).length,
        }));
        setRows(data);
      } catch (e: any) {
        setError(e.message || 'Impossible de charger les demandes.');
      } finally {
        setLoading(false);
      }
    };
    load();
    return () => { mounted = false; };
  }, []);

  const count = (s: RequestState) => rows.filter((x) => x.state === s).length;
  const list = rows.filter(
    (x) =>
      (f === 'all' || x.state === f) &&
      `${x.r.reference_number || x.r.ref} ${x.client?.name} ${x.r.goods_description || x.r.description}`.toLowerCase().includes(q.toLowerCase()),
  );

  if (loading) {
    return (
      <>
        <PageHead title="Demandes" sub="Chargement…" />
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          Chargement des demandes…
        </div>
      </>
    );
  }

  if (error) {
    return (
      <>
        <PageHead title="Demandes" sub="Suivi des demandes, de leurs états et de l'étape en cours" />
        <div className="card notice warn" style={{ padding: 24 }}>{error}</div>
      </>
    );
  }

  return (
    <>
      <PageHead
        title="Demandes"
        sub="Suivi des demandes, de leurs états et de l'étape en cours (lecture seule)"
        right={<SearchBox value={q} onChange={setQ} placeholder="Référence, client, marchandise…" />}
      />
      <Tabs
        value={f}
        onChange={setF}
        items={[
          { id: 'all', label: 'Toutes', count: rows.length },
          { id: 'awaiting', label: "En attente d'offres", count: count('awaiting') },
          { id: 'hasOffers', label: 'Offres reçues', count: count('hasOffers') },
          { id: 'inProgress', label: 'En cours', count: count('inProgress') },
          { id: 'completed', label: 'Terminées', count: count('completed') },
        ]}
      />
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Référence</th>
              <th>Client</th>
              <th>Marchandise</th>
              <th>Trajet</th>
              <th>État</th>
              <th>Offres</th>
              <th>Étape</th>
              <th>Redevance</th>
            </tr>
          </thead>
          <tbody>
            {list.map(({ r, state, client, offerCount }) => (
              <tr
                key={r.id}
                className="click"
                tabIndex={0}
                onClick={() => nav(`/admin/requests/${r.id}`)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    nav(`/admin/requests/${r.id}`);
                  }
                }}
              >
                <td>
                  <b>{r.reference_number || r.ref}</b>
                  <div className="muted">{fmtDate(r.created_at || r.createdAt)}</div>
                </td>
                <td>{client?.name}</td>
                <td>{r.goods_description || r.description}</td>
                <td>{PLACE_LABEL[r.origin_place || r.originPlace] || r.origin} ➔ {PLACE_LABEL[r.destination] || r.destination}</td>
                <td><RequestBadge s={state} /></td>
                <td>{offerCount}</td>
                <td>{r.selected_offer_id ? `${currentStep(r as any)}/10` : <span className="muted">—</span>}</td>
                <td>
                  {r.payment ? (
                    <Badge tone="ok">{r.payment.method === 'ONLINE' ? 'en ligne' : 'local'}</Badge>
                  ) : r.selected_offer_id ? (
                    <Badge tone="warn">À encaisser</Badge>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.length === 0 && <Empty text="Aucune demande." />}
      </div>
    </>
  );
}

export function RequestDetail() {
  const { hasRole } = useStore();
  const isSuperAdmin = hasRole('SUPER_ADMIN');
  const canViewDocuments = hasRole('SUPER_ADMIN') || hasRole('RESPONSABLE_OPERATIONS');
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<DocumentResponse | null>(null);
  const [docBusy, setDocBusy] = useState<string | null>(null);
  const [docError, setDocError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [r, setR] = useState<any>(null);
  const [offers, setOffers] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      setLoading(true);
      try {
        if (!id) throw new Error('ID manquant');
        const [transit, offs] = await Promise.all([transitService.byId(id), offerService.list()]);
        if (!mounted) return;
        setR(transit);
        setOffers((offs as any[]).filter((o: any) => o.requestId === transit.id));
      } catch (e: any) {
        setError(e.message || 'Demande introuvable.');
      } finally {
        setLoading(false);
      }
    };
    load();
    return () => { mounted = false; };
  }, [id]);

  if (loading) {
    return (
      <>
        <PageHead title="Demande" sub="Chargement…" />
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          Chargement du dossier…
        </div>
      </>
    );
  }

  if (error || !r) {
    return (
      <>
        <Link to="/demandes" className="row" style={{ marginBottom: 12 }}>
          <ArrowLeft size={16} /> Retour aux demandes
        </Link>
        <PageHead title="Demande" sub={error || 'Demande introuvable.'} />
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          {error || 'Aucune demande trouvée.'}
        </div>
      </>
    );
  }

  const state = requestState(r, offers);
  const chosen = offers.find((o: any) => o.id === r.selected_offer_id);
  const chosenPro = chosen && { name: chosen.provider_name || 'Transitaire' };
  const fee = chosen ? computeFee({ mode: 'fixed', fixedTnd: 65, percent: 1.5, minTnd: 40 }, chosen.amount) : null;

  // Documents attached to THIS demande only — GET /transits/:id returns the
  // request_documents rows for this request_id; nothing global is queried.
  // request_documents rows are raw snake_case; `description` carries the
  // document category code (e.g. commercial_invoice).
  const demandeDocs: DocumentResponse[] = ((Array.isArray(r.documents) ? r.documents : []) as unknown[])
    .map((d: unknown) =>
      normalizeDocumentResponse(
        d && typeof d === 'object'
          ? { ...(d as Record<string, unknown>), category: (d as any).category ?? (d as any).description }
          : d,
      ),
    )
    .filter((d): d is DocumentResponse => d !== null)
    .filter((d, i, arr) => arr.findIndex((x) => x.id === d.id) === i);

  const docTitle = (d: DocumentResponse) =>
    d.category ? getDocumentCategoryLabel(d.category) : d.originalName;

  const handleDocDownload = async (doc: DocumentResponse) => {
    if (docBusy) return;
    setDocBusy(doc.id);
    setDocError(null);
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
      const msg =
        status === 401 ? 'Session expirée. Veuillez vous reconnecter.'
        : status === 403 ? 'Accès non autorisé.'
        : status === 404 ? 'Fichier introuvable.'
        : status === 410 ? 'Lien expiré. Réessayez.'
        : e.message || 'Échec du téléchargement.';
      setDocError(msg);
      toast.show(msg, true);
    } finally {
      setDocBusy(null);
    }
  };

  return (
    <>
      <Link to="/demandes" className="row" style={{ marginBottom: 12 }}>
        <ArrowLeft size={16} /> Retour aux demandes
      </Link>
      <PageHead title={r.reference_number || r.ref} sub={`Créée le ${fmtDate(r.created_at || r.createdAt)}`} right={<RequestBadge s={state} />} />
      <div className="notice info" style={{ marginBottom: 16 }}>
        <Lock size={16} style={{ flex: 'none', marginTop: 2 }} />
        <span>Lecture seule : l’administration ne modifie ni les prix, ni les conditions convenues entre les parties. Seule exception : la confirmation manuelle d’un paiement TrustMove reçu localement (étape 7).</span>
      </div>

      <div className="grid cols-2">
        <div className="card">
          <h3>Demande</h3>
          <KV k="Marchandise">{r.goods_description || r.description}</KV>
          <KV k="Origine">{r.origin || '—'} — {PLACE_LABEL[r.origin_place || r.originPlace] || r.port_airport}</KV>
          <KV k="Arrivée">{PLACE_LABEL[r.destination] || r.port_airport}</KV>
          <KV k="Zone concernée">{r.zone || '—'}</KV>
          <KV k="Quantité">{fmtMoney(r.goods_quantity || r.quantity)} {r.goods_unit || r.unit}</KV>
          <KV k="Valeur">{fmtMoney(r.commercial_value || r.value)} {r.currency || 'TND'}</KV>
          <KV k="Document joint">{r.document_name ? <span>{r.document_name}</span> : 'Aucun'}</KV>
          <KV k="Client">{r.client_name || '—'} · {r.client_phone || '—'}</KV>
        </div>
        <div className="card">
          <h3>Offre choisie et redevance TrustMove</h3>
          {chosen && chosenPro ? (
            <>
              <KV k="Transitaire">{chosenPro.name}</KV>
              <KV k="Prix total">{fmtMoney(chosen.amount)} DT</KV>
              <KV k="Durée">{chosen.service_duration_days} jours</KV>
            </>
          ) : (
            <p className="muted" style={{ marginBottom: 10 }}>Aucune offre choisie pour le moment.</p>
          )}
          <KV k="Étape 7 — redevance">
            {r.payment ? (
              <span>
                <Badge tone="ok">Payée</Badge> {fmtMoney(r.payment.amount)} DT ·
                {r.payment.method === 'ONLINE' ? 'en ligne' : `localement (confirmé par ${r.payment.confirmed_by || 'admin'})`} ·
                réf. {r.payment.reference_number} · {fmtDateTime(r.payment.paid_at)}
              </span>
            ) : r.selected_offer_id ? (
              <Badge tone="warn">En attente de paiement</Badge>
            ) : (
              <span className="muted">Non ouverte</span>
            )}
          </KV>
          {r.selected_offer_id && !r.payment && isSuperAdmin && (
            <button className="btn" style={{ marginTop: 12 }} onClick={() => setConfirm(true)}>
              Confirmer un paiement reçu localement
            </button>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Offres reçues ({offers.length})</h3>
        {offers.length === 0 ? (
          <p className="muted">Aucune offre pour cette demande.</p>
        ) : (
          <div className="table-wrap" style={{ border: 0 }}>
            <table>
              <thead>
                <tr>
                  <th>Transitaire</th>
                  <th>Prix</th>
                  <th>Durée</th>
                  <th>Envoyée</th>
                  <th>Expire</th>
                  <th>État</th>
                </tr>
              </thead>
              <tbody>
                {offers.map((o: any) => (
                  <tr key={o.id}>
                    <td><b>{o.provider_name || 'Transitaire'}</b></td>
                    <td className="mono">{fmtMoney(o.amount)} DT</td>
                    <td>{o.service_duration_days} j</td>
                    <td>{fmtDateTime(o.created_at)}</td>
                    <td>{fmtDateTime(o.valid_until)}</td>
                    <td><OfferBadge s={offerState(o, r)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {canViewDocuments && (
        <div className="card" style={{ marginTop: 16 }}>
          <h3>Documents joints ({demandeDocs.length})</h3>
          {demandeDocs.length === 0 ? (
            <p className="muted">Aucun document joint à cette demande.</p>
          ) : (
            <div className="stack">
              {demandeDocs.map((doc) => {
                const title = docTitle(doc);
                const busy = docBusy === doc.id;
                return (
                  <div
                    className="docitem clickable"
                    key={doc.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setPreviewDoc(doc)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setPreviewDoc(doc);
                      }
                    }}
                  >
                    <div className="docitem-head">
                      <div className="docitem-name">{title}</div>
                    </div>
                    <div className="docitem-file">
                      <FileText size={18} />
                      <span className="docitem-filename">{doc.originalName}</span>
                    </div>
                    <div className="docitem-meta">
                      {fmtSize(doc.size)} · {doc.mimeType} · {fmtDate(doc.createdAt || doc.uploadedAt)}
                    </div>
                    <div className="docitem-actions">
                      {busy ? (
                        <Loader2 size={16} className="spin" />
                      ) : (
                        <>
                          <button
                            className="btn secondary sm"
                            onClick={(e) => { e.stopPropagation(); setPreviewDoc(doc); }}
                            aria-label={`Aperçu de ${title}`}
                            title="Aperçu"
                          >
                            <Eye size={14} /> Aperçu
                          </button>
                          <button
                            className="btn secondary sm"
                            onClick={(e) => { e.stopPropagation(); void handleDocDownload(doc); }}
                            aria-label={`Télécharger ${title}`}
                            title="Télécharger"
                          >
                            <Download size={14} /> Télécharger
                          </button>
                        </>
                      )}
                    </div>
                    {docError && <div className="notice warn" style={{ fontSize: '0.85rem' }}>{docError}</div>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {r.selected_offer_id && (
        <div className="card" style={{ marginTop: 16 }}>
          <h3>Suivi du dossier — {doneCount(r as any)}/10 étapes terminées</h3>
          <div className="progress" style={{ marginBottom: 14 }}><i style={{ width: `${(doneCount(r as any) / 10) * 100}%` }} /></div>
          <div className="timeline">
            {(r.steps ?? []).filter((s: any) => s.id <= 10).map((s: any) => (
              <div key={s.id} className={`step ${s.status}`}>
                <span className="dot">{s.status === 'done' ? <Check size={14} /> : s.id}</span>
                <div style={{ flex: 1 }}>
                  <div className="row between"><b>{STEP_NAMES[s.id] || `Étape ${s.id}`}</b><span className="muted">{s.date ? fmtDateTime(s.date) : ''}</span></div>
                  <div className="row"><Badge tone={s.status === 'done' ? 'ok' : s.status === 'doing' ? 'blue' : 'muted'}>{STEP_STATUS_LABEL[s.status as keyof typeof STEP_STATUS_LABEL]}</Badge>
                    {s.id === 5 && s.result && <Badge tone={s.result === 'rejete' ? 'danger' : 'warn'}>{s.result === 'rejete' ? 'Dossier rejeté' : 'Dossier provisoire'}</Badge>}</div>
                  {s.note && <div className="text-2" style={{ marginTop: 4 }}>« {s.note} »</div>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {previewDoc && (
        <Modal title="Aperçu du document" onClose={() => setPreviewDoc(null)} maxWidth="960px">
          <DocumentPreview
            doc={previewDoc}
            categoryLabel={docTitle(previewDoc)}
            providerName={r.client_name ?? undefined}
            onDownload={() => void handleDocDownload(previewDoc)}
          />
        </Modal>
      )}
      {confirm && (
        <Modal title="Confirmer le paiement local" onClose={() => setConfirm(false)}>
          <p className="text-2">
            Confirmez que {fee === null ? 'aucune offre choisie valide' : `${fmtMoney(fee)} DT`} de redevance TrustMove ont été reçus pour le dossier {r.reference_number || r.ref}. L’étape 7 passera à « Terminée » et l’action sera enregistrée dans le journal.
          </p>
          <div className="actions">
            <button className="btn ghost" onClick={() => setConfirm(false)}>Annuler</button>
            <button
              className="btn ok"
              onClick={() => {
                paymentService
                  .confirmLocal(r.id, { status: 'COMPLETED' })
                  .then(() => {
                    toast.show('Paiement confirmé, étape 7 mise à jour.');
                    setConfirm(false);
                    window.location.reload();
                  })
                  .catch((e: any) => toast.show(e.message || 'Échec de la confirmation.', true));
              }}
            >
              Confirmer
            </button>
          </div>
        </Modal>
      )}
      {toast.node}
    </>
  );
}
