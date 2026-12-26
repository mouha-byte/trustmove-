import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Empty, Modal, PageHead, Stat, useToast, type Tone } from '../components/ui';
import { fmtDateTime, fmtMoney } from '../lib/derive';
import { paymentService, type PaymentRow } from '../services/payment.service';

const TITLE = 'Paiements TrustMove';
const SUB = 'Redevances de l’étape 7 : en ligne (ClicToPay) ou confirmées manuellement';

const STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'En attente', tone: 'warn' },
  processing: { label: 'En cours', tone: 'warn' },
  succeeded: { label: 'Payé', tone: 'ok' },
  failed: { label: 'Échoué', tone: 'danger' },
  cancelled: { label: 'Annulé', tone: 'muted' },
  refunded: { label: 'Remboursé', tone: 'muted' },
};

const isOpen = (p: PaymentRow) => p.status === 'pending' || p.status === 'processing';
const isLocal = (p: PaymentRow) => p.payment_method === 'local';
const total = (rows: PaymentRow[]) => rows.reduce((sum, p) => sum + Number(p.amount ?? 0), 0);

const Dossier = ({ p }: { p: PaymentRow }) =>
  p.request_id ? <Link to={`/demandes/${p.request_id}`}><b>{p.request_reference || 'Voir'}</b></Link> : <>—</>;

export default function Payments() {
  const toast = useToast();
  const [target, setTarget] = useState<PaymentRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<PaymentRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      paymentService
        .listAll()
        .then((data) => { setRows(data); setError(null); })
        .catch((e: any) => setError(e.message || 'Impossible de charger les paiements.')),
    [],
  );
  useEffect(() => { void load(); }, [load]);

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await action();
      toast.show(done);
      setTarget(null);
      await load();
    } catch (e: any) {
      toast.show(e.message || 'L’opération a échoué.', true);
    } finally {
      setBusy(false);
    }
  };

  if (error) {
    return (
      <>
        <PageHead title={TITLE} sub={SUB} />
        <div className="card notice warn" style={{ padding: 24 }}>{error}</div>
      </>
    );
  }
  if (!rows) {
    return (
      <>
        <PageHead title={TITLE} sub="Chargement…" />
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>Chargement des paiements…</div>
      </>
    );
  }

  const open = rows.filter(isOpen);
  const history = rows.filter((p) => !isOpen(p));
  const paid = rows.filter((p) => p.status === 'succeeded');

  return (
    <>
      <PageHead title={TITLE} sub={SUB} />
      <div className="grid cols-4">
        <Stat label="En ligne (ClicToPay)" value={`${fmtMoney(total(paid.filter((p) => !isLocal(p))))} DT`} tone="var(--ok)" />
        <Stat label="Confirmés localement" value={`${fmtMoney(total(paid.filter(isLocal)))} DT`} tone="var(--ok)" />
        <Stat label="À encaisser" value={open.length} tone="var(--warn)" sub={`≈ ${fmtMoney(total(open))} DT`} />
        <Stat label="Total encaissé" value={`${fmtMoney(total(paid))} DT`} />
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Paiements non terminés</h3>
        {open.length === 0 ? (
          <p className="muted">Aucun paiement en attente.</p>
        ) : (
          <div className="table-wrap" style={{ border: 0 }}>
            <table>
              <thead>
                <tr><th>Créé le</th><th>Dossier</th><th>Client</th><th>Marchandise</th><th>État</th><th>Montant</th><th></th></tr>
              </thead>
              <tbody>
                {open.map((p) => (
                  <tr key={p.id}>
                    <td>{fmtDateTime(p.created_at)}</td>
                    <td><Dossier p={p} /></td>
                    <td>{p.client_name || '—'}</td>
                    <td>{p.goods_description || '—'}</td>
                    <td><Badge tone={STATUS[p.status]?.tone}>{STATUS[p.status]?.label ?? p.status}</Badge></td>
                    <td className="mono">{fmtMoney(p.amount)} DT</td>
                    <td style={{ textAlign: 'end' }}>
                      {isLocal(p) ? (
                        <button className="btn secondary sm" disabled={busy} onClick={() => setTarget(p)}>Confirmer paiement local</button>
                      ) : p.payment_provider === 'clictopay' ? (
                        <button className="btn secondary sm" disabled={busy} onClick={() => run(() => paymentService.verifyGateway(p.id), 'État vérifié auprès de ClicToPay.')}>
                          Vérifier avec ClicToPay
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Historique</h3>
        {history.length === 0 ? (
          <Empty text="Aucun paiement." />
        ) : (
          <div className="table-wrap" style={{ border: 0 }}>
            <table>
              <thead>
                <tr><th>Date</th><th>Dossier</th><th>Client</th><th>Mode</th><th>État</th><th>Référence</th><th>Montant</th></tr>
              </thead>
              <tbody>
                {history.map((p) => (
                  <tr key={p.id}>
                    <td>{fmtDateTime(p.paid_at || p.created_at)}</td>
                    <td><Dossier p={p} /></td>
                    <td>{p.client_name || '—'}</td>
                    <td><Badge tone={isLocal(p) ? 'muted' : 'blue'}>{isLocal(p) ? 'Local' : 'En ligne'}</Badge></td>
                    <td><Badge tone={STATUS[p.status]?.tone}>{STATUS[p.status]?.label ?? p.status}</Badge></td>
                    <td className="mono">{p.reference_number || '—'}</td>
                    <td className="mono">{fmtMoney(p.amount)} DT</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {target && (
        <Modal title="Confirmer le paiement local" onClose={() => setTarget(null)}>
          <p className="text-2">
            Confirmez la réception de {fmtMoney(target.amount)} DT pour le dossier {target.request_reference || target.reference_number}. L’étape 7 sera marquée « Terminée » et l’opération sera journalisée.
          </p>
          <div className="actions">
            <button className="btn ghost" onClick={() => setTarget(null)}>Annuler</button>
            <button className="btn ok" disabled={busy} onClick={() => run(() => paymentService.confirmLocal(target.id, { status: 'COMPLETED' }), 'Paiement confirmé.')}>
              Confirmer
            </button>
          </div>
        </Modal>
      )}
      {toast.node}
    </>
  );
}
