import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Lock } from 'lucide-react';
import {
  Empty,
  OfferBadge,
  PageHead,
  Tabs,
  useToast,
} from '../components/ui';
import { fmtDateTime, fmtMoney, offerState } from '../lib/derive';
import type { OfferState } from '../types';
import { offerService } from '../services/offer.service';

export default function Offers() {
  const toast = useToast();
  const [f, setF] = useState<'all' | OfferState>('all');
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<{ o: any; r: any; state: OfferState; pro: any }[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    offerService
      .list()
      .then((offs) => {
        if (!mounted) return;
        const data = offs.map((o: any) => ({ o, r: null, state: offerState(o, undefined) as OfferState, pro: { name: o.provider_name || 'Transitaire' } }));
        setRows(data.sort((a: any, b: any) => b.o.created_at.localeCompare(a.o.created_at)));
      })
      .catch((e: any) => {
        if (mounted) setError(e.message || 'Impossible de charger les offres.');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => { mounted = false; };
  }, []);

  const count = (s: OfferState) => rows.filter((x) => x.state === s).length;
  const list = rows.filter((x) => f === 'all' || x.state === f);

  if (loading) {
    return (
      <>
        <PageHead title="Offres" sub="Chargement…" />
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          Chargement des offres…
        </div>
      </>
    );
  }

  if (error) {
    return (
      <>
        <PageHead title="Offres" sub="Offres envoyées par les transitaires (validité 24 h fixée par le système)" />
        <div className="card notice warn" style={{ padding: 24 }}>{error}</div>
      </>
    );
  }

  return (
    <>
      <PageHead title="Offres" sub="Offres envoyées par les transitaires (validité 24 h fixée par le système)" />
      <div className="notice info" style={{ marginBottom: 16 }}>
        <Lock size={16} style={{ flex: 'none', marginTop: 2 }} />
        <span>Lecture seule : l’administration ne peut pas modifier les prix ni les conditions d’une offre.</span>
      </div>
      <Tabs
        value={f}
        onChange={setF}
        items={[
          { id: 'all', label: 'Toutes', count: rows.length },
          { id: 'pending', label: 'En attente du client', count: count('pending') },
          { id: 'selected', label: 'Choisies', count: count('selected') },
          { id: 'rejected', label: 'Non choisies', count: count('rejected') },
          { id: 'expired', label: 'Expirées', count: count('expired') },
        ]}
      />
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Demande</th>
              <th>Transitaire</th>
              <th>Prix total</th>
              <th>Durée</th>
              <th>Envoyée</th>
              <th>Expire</th>
              <th>État</th>
            </tr>
          </thead>
          <tbody>
            {list.map(({ o, r, state, pro }) => (
              <tr key={o.id}>
                <td>{r && <Link to={`/demandes/${r.id}`}><b>{r.reference_number || r.ref}</b></Link>}</td>
                <td>{pro?.name}</td>
                <td className="mono">{fmtMoney(o.amount)} DT</td>
                <td>{o.service_duration_days} j</td>
                <td>{fmtDateTime(o.created_at)}</td>
                <td>{fmtDateTime(o.valid_until)}</td>
                <td><OfferBadge s={state} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.length === 0 && <Empty text="Aucune offre." />}
      </div>
      {toast.node}
    </>
  );
}
