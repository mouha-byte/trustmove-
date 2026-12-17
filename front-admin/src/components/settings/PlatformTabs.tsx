/**
 * Réglages tabs 1 & 2 — platform settings backed by GET/PATCH /admin/settings.
 * Auto-save: selects commit immediately; text/number inputs commit on blur or
 * after a 1.2s debounce via AutoField, with per-field saving feedback.
 */

import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Lock } from 'lucide-react';
import { adminService } from '../../services/admin.service';
import { useToast } from '../ui';
import { AutoField } from './shared';
import { computeFee } from '../../lib/derive';

interface Props {
  settings: Record<string, string>;
  onSaved: (key: string, value: string) => void;
}

function useSettingSaver(onSaved: (key: string, value: string) => void) {
  const toast = useToast();
  const [saving, setSaving] = useState<string | null>(null);
  const save = async (key: string, value: string, label: string) => {
    setSaving(key);
    try {
      await adminService.updateSetting({ key, value });
      onSaved(key, value);
      toast.show(`Réglage enregistré : ${label}`);
    } catch (e: any) {
      toast.show(e.message || `Échec de l'enregistrement de ${label}.`, true);
    } finally {
      setSaving(null);
    }
  };
  return { save, saving, toastNode: toast.node };
}


export function FeeTab({ settings, onSaved }: Props) {
  const { save, saving, toastNode } = useSettingSaver(onSaved);
  const get = (key: string, def = '') => settings[key] ?? def;
  const [previewOffer, setPreviewOffer] = useState('500');

  const feeMode = get('trustmove_fee_mode', 'fixed');
  const fixedTnd = Number(get('trustmove_fee_fixed_tnd', '65')) || 0;
  const percent = Number(get('trustmove_fee_percent', '1.5')) || 0;
  const minTnd = Number(get('trustmove_fee_min_tnd', '40')) || 0;

  const numOrNull = (v: string) => (v.trim() === '' || Number.isNaN(Number(v)) ? null : Number(v));
  const nonNeg = (v: string) => (numOrNull(v) === null ? 'Nombre requis.' : Number(v) < 0 ? 'Doit être ≥ 0.' : null);

  const offerAmount = Number(previewOffer);
  const previewFee =
    Number.isFinite(offerAmount) && offerAmount > 0
      ? computeFee(
          { mode: feeMode === 'percent' ? 'percent' : 'fixed', fixedTnd, percent, minTnd },
          offerAmount,
        )
      : null;

  const methodExplanation =
    feeMode === 'fixed'
      ? `Montant fixe : chaque dossier approuvé ajoute ${fixedTnd} DT de redevance TrustMove, quel que soit le prix de l'offre.`
      : `Pourcentage : la redevance est ${percent} % du prix de l'offre retenue, avec un minimum de ${minTnd} DT par dossier.`;

  return (
    <>
      <div className="grid cols-2">
        <div className="card">
          <h3>Redevances TrustMove (étape 7)</h3>
          <div className="field"><label>Mode de calcul</label>
            <select className="select" value={feeMode} disabled={saving === 'trustmove_fee_mode'}
              onChange={(e) => void save('trustmove_fee_mode', e.target.value, 'Mode de calcul')}>
              <option value="fixed">Montant fixe par dossier</option>
              <option value="percent">Pourcentage du prix de l'offre</option>
            </select>
            {saving === 'trustmove_fee_mode' && <span className="hint">Enregistrement…</span>}
          </div>
          {feeMode === 'fixed' ? (
            <div className="field"><label>Montant (DT)</label>
              <AutoField className="input" type="number" min={0} value={String(fixedTnd)}
                validate={nonNeg}
                onCommit={(v) => void save('trustmove_fee_fixed_tnd', v, 'Montant fixe')}
                disabled={saving === 'trustmove_fee_fixed_tnd'} />
              {saving === 'trustmove_fee_fixed_tnd' && <span className="hint">Enregistrement…</span>}
            </div>
          ) : (
            <>
              <div className="field"><label>Pourcentage (%)</label>
                <AutoField className="input" type="number" min={0} step={0.1} value={String(percent)}
                  validate={nonNeg}
                  onCommit={(v) => void save('trustmove_fee_percent', v, 'Pourcentage')}
                  disabled={saving === 'trustmove_fee_percent'} />
                {saving === 'trustmove_fee_percent' && <span className="hint">Enregistrement…</span>}
              </div>
              <div className="field"><label>Minimum (DT)</label>
                <AutoField className="input" type="number" min={0} value={String(minTnd)}
                  validate={nonNeg}
                  onCommit={(v) => void save('trustmove_fee_min_tnd', v, 'Minimum')}
                  disabled={saving === 'trustmove_fee_min_tnd'} />
                {saving === 'trustmove_fee_min_tnd' && <span className="hint">Enregistrement…</span>}
              </div>
            </>
          )}
          <p className="hint">{methodExplanation}</p>
          <p className="hint">Appliqué : {feeMode === 'fixed' ? `${fixedTnd} DT par dossier` : `${percent} % du prix de l'offre (minimum ${minTnd} DT)`}</p>
        </div>
        <div className="card">
          <h3>Validité des offres</h3>
          <div className="notice info"><Lock size={16} style={{ flex: 'none', marginTop: 2 }} /><span>24 heures, fixée par le système (cahier §7.1.3).</span></div>
        </div>
      </div>
      <div className="card" style={{ marginTop: 16, maxWidth: 640 }}>
        <h3>Aperçu du calcul</h3>
        <div className="field" style={{ maxWidth: 220 }}>
          <label>Prix d'offre exemple (DT)</label>
          <input className="input" type="number" min={0} value={previewOffer}
            onChange={(e) => setPreviewOffer(e.target.value)} />
        </div>
        {previewFee != null ? (
          <p className="hint" style={{ fontSize: '0.95rem' }}>
            Pour une offre de <strong>{offerAmount.toLocaleString('fr-FR')} DT</strong>, la redevance TrustMove serait de{' '}
            <strong>{previewFee.toLocaleString('fr-FR')} DT</strong>.
          </p>
        ) : (
          <p className="hint">Saisissez un montant d'offre positif pour voir l'aperçu.</p>
        )}
      </div>
      {toastNode}
    </>
  );
}

interface WaDraft {
  number: string;
  message: string;
  openHour: string;
  closeHour: string;
  offMessage: string;
}

const WA_DEFAULTS: WaDraft = {
  number: '',
  message: 'Bonjour TrustMove, je souhaite une consultation gratuite.',
  openHour: '9',
  closeHour: '18',
  offMessage: "Hors horaires d'ouverture : l'équipe vous répondra à la réouverture.",
};

const digits = (v: string) => /^\d{6,15}$/.test(v);
const validHour = (v: string) => /^\d{1,2}$/.test(v) && Number(v) >= 0 && Number(v) <= 24;

export function WhatsAppTab({ settings, onSaved }: Props) {
  const toast = useToast();
  const get = (key: string, def = '') => settings[key] ?? def;

  const saved: WaDraft = useMemo(() => ({
    number: get('whatsapp_number', '').replace(/\D/g, ''),
    message: get('whatsapp_message', WA_DEFAULTS.message),
    openHour: get('whatsapp_open_hour', '9'),
    closeHour: get('whatsapp_close_hour', '18'),
    offMessage: get('whatsapp_off_hours_message', WA_DEFAULTS.offMessage),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [settings]);

  const [draft, setDraft] = useState<WaDraft>(saved);
  const [errors, setErrors] = useState<Partial<Record<keyof WaDraft, string>>>({});
  const [saving, setSaving] = useState(false);

  // Resync the draft when the server values change (after a successful save).
  useEffect(() => setDraft(saved), [saved]);

  const dirty = useMemo(
    () => (Object.keys(saved) as (keyof WaDraft)[]).some((k) => draft[k] !== saved[k]),
    [draft, saved],
  );

  const set = <K extends keyof WaDraft>(k: K, v: WaDraft[K]) =>
    setDraft((d) => ({ ...d, [k]: v }));

  const waLink =
    digits(draft.number) && draft.message.trim()
      ? `https://wa.me/${draft.number}?text=${encodeURIComponent(draft.message.trim())}`
      : null;

  const validate = (): boolean => {
    const e: Partial<Record<keyof WaDraft, string>> = {};
    if (!digits(draft.number)) e.number = 'Numéro invalide : 6 à 15 chiffres, format international sans « + ».';
    if (!validHour(draft.openHour)) e.openHour = 'Heure invalide (0–24).';
    if (!validHour(draft.closeHour)) e.closeHour = 'Heure invalide (0–24).';
    if (validHour(draft.openHour) && validHour(draft.closeHour) && Number(draft.openHour) >= Number(draft.closeHour))
      e.closeHour = 'La fermeture doit être après l’ouverture.';
    if (!draft.offMessage.trim()) e.offMessage = 'Le message hors horaires est obligatoire.';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSave = async () => {
    if (saving || !validate()) return;
    setSaving(true);
    try {
      const writes: [string, string, string][] = [];
      if (draft.number !== saved.number) writes.push(['whatsapp_number', draft.number, 'Numéro WhatsApp']);
      if (draft.message !== saved.message) writes.push(['whatsapp_message', draft.message, 'Message WhatsApp']);
      if (draft.openHour !== saved.openHour) writes.push(['whatsapp_open_hour', draft.openHour, "Heure d'ouverture"]);
      if (draft.closeHour !== saved.closeHour) writes.push(['whatsapp_close_hour', draft.closeHour, 'Heure de fermeture']);
      if (draft.offMessage !== saved.offMessage) writes.push(['whatsapp_off_hours_message', draft.offMessage, 'Message hors horaires']);
      for (const [key, value] of writes) {
        await adminService.updateSetting({ key, value });
        onSaved(key, value);
      }
      toast.show(writes.length ? 'Configuration WhatsApp enregistrée.' : 'Aucune modification.');
    } catch (e: any) {
      toast.show(e.message || 'Échec de l’enregistrement.', true);
    } finally {
      setSaving(false);
    }
  };

  const fieldError = (k: keyof WaDraft) => errors[k] ? <span className="error-text">{errors[k]}</span> : null;

  return (
    <div className="stack" style={{ maxWidth: 720 }}>
      {dirty && (
        <div className="notice warn">
          <span>Modifications non enregistrées — cliquez sur « Enregistrer » pour les appliquer.</span>
        </div>
      )}
      <div className="grid cols-2">
        <div className="card">
          <h3>Contact officiel</h3>
          <div className="field">
            <label>Numéro WhatsApp (format international sans « + »)</label>
            <input className="input" inputMode="numeric" value={draft.number}
              onChange={(e) => set('number', e.target.value.replace(/\D/g, ''))} />
            {fieldError('number')}
          </div>
          <div className="field">
            <label>Message de consultation prérempli</label>
            <textarea className="textarea" value={draft.message} onChange={(e) => set('message', e.target.value)} />
          </div>
          {waLink && (
            <div className="field">
              <label>Aperçu du lien</label>
              <a className="btn secondary sm" href={waLink} target="_blank" rel="noreferrer">
                <ExternalLink size={14} /> Ouvrir wa.me/{draft.number}
              </a>
            </div>
          )}
        </div>
        <div className="card">
          <h3>Horaires d’ouverture</h3>
          <div className="grid cols-2">
            <div className="field">
              <label>Ouverture (heure)</label>
              <input className="input" type="number" min={0} max={23} value={draft.openHour}
                onChange={(e) => set('openHour', e.target.value)} />
              {fieldError('openHour')}
            </div>
            <div className="field">
              <label>Fermeture (heure)</label>
              <input className="input" type="number" min={1} max={24} value={draft.closeHour}
                onChange={(e) => set('closeHour', e.target.value)} />
              {fieldError('closeHour')}
            </div>
          </div>
          <p className="hint">Horaires exprimés dans le fuseau horaire du serveur (non configuré côté client).</p>
        </div>
      </div>
      <div className="card">
        <h3>Hors horaires d’ouverture</h3>
        <div className="field">
          <label>Message affiché hors horaires</label>
          <textarea className="textarea" value={draft.offMessage} onChange={(e) => set('offMessage', e.target.value)} />
          {fieldError('offMessage')}
        </div>
        {draft.offMessage.trim() && (
          <div className="notice info">
            <span><strong>Aperçu :</strong> {draft.offMessage}</span>
          </div>
        )}
      </div>
      <div className="row">
        <button className="btn" disabled={saving || !dirty} onClick={() => void handleSave()}>
          {saving ? 'Enregistrement…' : 'Enregistrer'}
        </button>
        <button className="btn ghost" disabled={saving || !dirty}
          onClick={() => { setDraft(saved); setErrors({}); }}>
          Annuler
        </button>
        <span className="hint">Les valeurs affichées sont celles actuellement enregistrées.</span>
      </div>
      {toast.node}
    </div>
  );
}
