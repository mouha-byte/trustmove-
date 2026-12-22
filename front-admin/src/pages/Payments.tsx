import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  Badge,
  Empty,
  Modal,
  PageHead,
  Stat,
  useToast,
} from '../components/ui';
import { fmtDateTime, fmtMoney } from '../lib/derive';
import { paymentService } from '../services/payment.service';

export default function Payments() {
  const toast = useToast();
  const [target, setTarget] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [paid, setPaid] = useState<any[]>([]);
  const [pending, setPending] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    paymentService
      .list()
      .then((data: any[]) => {
        if (!mounted) return;
        const p = data.filter((r: any) => r.payment_status === 'COMPLETED' || r.payment).sort(
          (a: any, b: any) => (b.paid_at || b.created_at).localeCompare(a.paid_at || a.created_at),
        );
        const pend = data.filter((r: any) => (r.selected_offer_id && !r.payment) || r.payment_status === 'PENDING');
        setPaid(p);
        setPending(pend);
      })
      .catch((e: any) => setError(e.message || 'Impossible de charger les paiements.'))
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => { mounted = false; };
  }, []);

  const sum = (m: 'ONLINE' | 'LOCAL') =>
    paid.filter((r: any) => r.payment?.method === m).reduce((a: number, r: any) => a + (r.payment?.amount ?? 0), 0);
  const pendingFees = pending.map((r: any) => {
    const amount = r.payment_amount ?? r.amount ?? 0;
    return amount;
  });
  const pendingFeeTotal = pendingFees.reduce<number>((total: number, fee: number) => total + fee, 0);
  const targetOffer = target && { amount: target.payment_amount ?? target.amount ?? 0 };
  const targetFee = targetOffer ? targetOffer.amount : null;
  const client = (r: any) => r.client_name || '—';

  if (loading) {
    return (
      <>
        <PageHead title="Paiements TrustMove" sub="Chargement…" />
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          Chargement des paiements…
        </div>
      </>
    );
  }

  if (error) {
    return (
      <>
        <PageHead title="Paiements TrustMove" sub="Redevances de l’étape 7 : en ligne (ClicToPay) ou confirmées manuellement" />
        <div className="card notice warn" style={{ padding: 24 }}>{error}</div>
      </>
    );
  }

  return (
    <>
      <PageHead title="Paiements TrustMove" sub="Redevances de l’étape 7 : en ligne (ClicToPay) ou confirmées manuellement" />
      <div className="grid cols-4">
        <Stat label="En ligne (ClicToPay)" value={`${fmtMoney(sum('ONLINE'))} DT`} tone="var(--ok)" />
        <Stat label="Confirmés localement" value={`${fmtMoney(sum('LOCAL'))} DT`} tone="var(--ok)" />
        <Stat label="À encaisser" value={pending.length} tone="var(--warn)" sub={`≈ ${fmtMoney(pendingFeeTotal)} DT`} />
        <Stat label="Total encaissé" value={`${fmtMoney(sum('ONLINE') + sum('LOCAL'))} DT`} />
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Dossiers en attente de paiement (étape 7)</h3>
        {pending.length === 0 ? (
          <p className="muted">Aucun dossier en attente.</p>
        ) : (
          <div className="table-wrap" style={{ border: 0 }}>
            <table>
              <thead>
                <tr><th>Dossier</th><th>Client</th><th>Marchandise</th><th></th></tr>
              </thead>
              <tbody>
                {pending.map((r: any) => (
                  <tr key={r.id}>
                    <td><Link to={`/demandes/${r.id}`}><b>{r.reference_number || r.ref}</b></Link></td>
                    <td>{client(r)}</td>
                    <td>{r.goods_description || r.description}</td>
                    <td style={{ textAlign: 'end' }}>
                      <button className="btn secondary sm" onClick={() => setTarget(r)}>
                        Confirmer paiement local
                      </button>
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
        {paid.length === 0 ? (
          <Empty text="Aucun paiement." />
        ) : (
          <div className="table-wrap" style={{ border: 0 }}>
            <table>
              <thead>
                <tr><th>Date</th><th>Dossier</th><th>Client</th><th>Mode</th><th>Référence</th><th>Montant</th></tr>
              </thead>
              <tbody>
                {paid.map((r: any) => (
                  <tr key={r.id}>
                    <td>{fmtDateTime(r.payment?.paid_at || r.paid_at)}</td>
                    <td><Link to={`/demandes/${r.id}`}><b>{r.reference_number || r.ref}</b></Link></td>
                    <td>{client(r)}</td>
                    <td><Badge tone={r.payment?.method === 'ONLINE' ? 'blue' : 'muted'}>{r.payment?.method === 'ONLINE' ? 'En ligne' : 'Local'}</Badge></td>
                    <td className="mono">{r.payment?.reference_number || '—'}</td>
                    <td className="mono">{fmtMoney(r.payment?.amount || r.amount)} DT</td>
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
            Confirmez la réception de {targetFee === null ? 'un montant indisponible : aucune offre choisie valide' : `${fmtMoney(targetFee)} DT`} pour le dossier {target.reference_number || target.ref}. L’étape 7 sera marquée « Terminée » et l’opération sera journalisée.
          </p>
          <div className="actions">
            <button className="btn ghost" onClick={() => setTarget(null)}>Annuler</button>
            <button
              className="btn ok"
              onClick={() => {
                paymentService
                  .confirmLocal(target.id, { status: 'COMPLETED' })
                  .then(() => {
                    toast.show('Paiement confirmé.');
                    setTarget(null);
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
