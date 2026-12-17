import React, { memo, useEffect, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import type { OfferState, RequestState, Verification } from '../types';
import { OFFER_STATE_LABEL, REQUEST_STATE_LABEL, VERIFICATION_LABEL } from '../lib/labels';

export type Tone = 'ok' | 'warn' | 'danger' | 'blue' | 'muted';
export const Badge = memo(({ tone = 'blue', children, style }: { tone?: Tone; children: React.ReactNode; style?: React.CSSProperties }) => <span className={`badge ${tone}`} style={style}>{children}</span>);

const VTONE: Record<Verification, Tone> = { pending: 'warn', incomplete: 'warn', approved: 'ok', rejected: 'danger', suspended: 'danger' };
export const VerifBadge = memo(({ v }: { v: Verification }) => <Badge tone={VTONE[v]}>{VERIFICATION_LABEL[v]}</Badge>);

const RTONE: Record<RequestState, Tone> = { awaiting: 'warn', hasOffers: 'blue', inProgress: 'blue', completed: 'ok' };
export const RequestBadge = memo(({ s }: { s: RequestState }) => <Badge tone={RTONE[s]}>{REQUEST_STATE_LABEL[s]}</Badge>);

const OTONE: Record<OfferState, Tone> = { pending: 'warn', selected: 'ok', rejected: 'muted', expired: 'danger' };
export const OfferBadge = memo(({ s }: { s: OfferState }) => <Badge tone={OTONE[s]}>{OFFER_STATE_LABEL[s]}</Badge>);

export const PageHead = memo(({ title, sub, right }: { title: string; sub?: string; right?: React.ReactNode }) => (
  <div className="page-head">
    <div>
      <h1>{title}</h1>
      {sub && <p>{sub}</p>}
    </div>
    {right}
  </div>
));

export const Stat = memo(({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: string; tone?: string }) => (
  <div className="card stat">
    <span className="v" style={tone ? { color: tone } : undefined}>{value}</span>
    <span className="l">{label}</span>
    {sub && <span className="s">{sub}</span>}
  </div>
));

export const KV = memo(({ k, children }: { k: string; children: React.ReactNode }) => (
  <div className="kv">
    <span className="k">{k}</span>
    <span>{children}</span>
  </div>
));

export const SearchBox = memo(({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) => (
  <div className="search">
    <Search size={16} />
    <input className="input" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
  </div>
));

export const Tabs = <T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { id: T; label: string; count?: number; icon?: React.ReactNode }[] }) => (
  <div className="tabs">
    {items.map((i) => (
      <button key={i.id} className={`tab ${value === i.id ? 'active' : ''}`} onClick={() => onChange(i.id)}>
        {i.icon}
        {i.label}{i.count !== undefined ? ` (${i.count})` : ''}
      </button>
    ))}
  </div>
);

export const Empty = memo(({ text }: { text: string }) => <div className="muted" style={{ textAlign: 'center', padding: 28 }}>{text}</div>);

export function Modal({ title, children, onClose, maxWidth }: { title: string; children: React.ReactNode; onClose: () => void; maxWidth?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" style={{ maxWidth: maxWidth || '480px' }}>
        <div className="row between">
          <h3>{title}</h3>
          <button className="btn ghost sm" onClick={onClose} aria-label="Fermer"><X size={14} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Modal de décision : motif obligatoire quand `reasonRequired` (cahier §7.3 : décisions justifiées et tracées). */
export function DecisionModal({ title, description, confirmLabel, reasonRequired, danger, busy, onConfirm, onClose }: {
  title: string; description?: string; confirmLabel: string; reasonRequired: boolean; danger?: boolean; busy?: boolean;
  onConfirm: (reason: string) => void; onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const invalid = reasonRequired && !reason.trim();
  return (
    <Modal title={title} onClose={busy ? () => {} : onClose}>
      {description && <p className="text-2" style={{ marginBottom: 12 }}>{description}</p>}
      <div className="field">
        <label>Motif{reasonRequired ? ' (obligatoire)' : ' (facultatif)'}</label>
        <textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ce motif sera visible par l'utilisateur et enregistré dans le journal." disabled={busy} />
        {touched && invalid && <span className="error-text">Le motif est obligatoire.</span>}
      </div>
      <div className="actions">
        <button className="btn ghost" onClick={onClose} disabled={busy}>Annuler</button>
        <button
          className={`btn ${danger ? 'danger' : ''}`}
          disabled={busy || invalid}
          onClick={() => {
            setTouched(true);
            if (!invalid && !busy) onConfirm(reason);
          }}
        >
          {busy && <Loader2 size={14} className="spin" />}
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function useToast() {
  const [t, setT] = useState<{ msg: string; err?: boolean } | null>(null);
  const show = (msg: string, err = false) => {
    setT({ msg, err });
    setTimeout(() => setT(null), 3200);
  };
  const node = t ? <div className={`toast ${t.err ? 'err' : ''}`}>{t.msg}</div> : null;
  return { show, node };
}
