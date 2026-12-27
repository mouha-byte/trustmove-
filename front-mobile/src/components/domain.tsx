import React from 'react';
import { Pressable, View } from 'react-native';
import {
  Check, ChevronLeft, ChevronRight, Clock, CreditCard, Lock, Mail, MessageCircle, Phone,
} from 'lucide-react-native';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../hooks/useLang';
import { useNow } from '../hooks/useNow';
import { Txt } from './Txt';
import { Badge, Button, Card, Row, Tone } from './ui';
import type { Offer, OfferState, RequestState, TransitRequest, VerificationStatus } from '../types';
import { FEE_STEP, OFFPLATFORM_STEPS, RESULT_STEP, STEP_IDS } from '../data/options';
import { computeFee, doneCount, formatDate, formatMoney, remaining } from '../utils/derive';
import { formatWhatsAppMessage, openLink, openWhatsApp } from '../utils/whatsapp';
import { useApp } from '../store/AppContext';
import { useToast } from '../store/Toast';

export function Chevron({ size = 18, color }: { size?: number; color?: string }) {
  const { colors } = useTheme();
  const { rtl } = useLang();
  const I = rtl ? ChevronLeft : ChevronRight;
  return <I size={size} color={color ?? colors.textMuted} />;
}

/* ── Badges d'état ── */
export function RequestStateBadge({ state }: { state: RequestState }) {
  const { t } = useLang();
  const map: Record<RequestState, { tone: Tone; key: string }> = {
    awaiting: { tone: 'warn', key: 'requests.stateAwaiting' },
    hasOffers: { tone: 'blue', key: 'requests.stateHasOffers' },
    inProgress: { tone: 'blue', key: 'requests.stateInProgress' },
    completed: { tone: 'ok', key: 'requests.stateCompleted' },
  };
  return <Badge tone={map[state].tone} label={t(map[state].key)} />;
}

export function OfferStateBadge({ state }: { state: OfferState }) {
  const { t } = useLang();
  const map: Record<OfferState, { tone: Tone; key: string }> = {
    pending: { tone: 'warn', key: 'proRequests.waiting' },
    selected: { tone: 'ok', key: 'offer.chosen' },
    rejected: { tone: 'muted', key: 'offer.rejected' },
    expired: { tone: 'danger', key: 'offer.expired' },
  };
  return <Badge tone={map[state].tone} label={t(map[state].key)} />;
}

export function VerificationBadge({ status }: { status: VerificationStatus }) {
  const { t } = useLang();
  const map: Record<VerificationStatus, Tone> = {
    pending: 'warn', incomplete: 'warn', approved: 'ok', rejected: 'danger', suspended: 'danger',
  };
  return <Badge tone={map[status]} label={t(`verification.${status}`)} />;
}

/* ── Compteur 24 h ── */
export function Countdown({ expiresAt }: { expiresAt: string }) {
  const { colors } = useTheme();
  const { t } = useLang();
  const now = useNow();
  const r = remaining(expiresAt, now);
  const urgent = r.ms < 2 * 3600 * 1000;
  const c = r.ms === 0 ? colors.danger : urgent ? colors.warn : colors.blue;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Clock size={14} color={c} />
      <Txt w="bold" size={12.5} color={c}>
        {r.ms === 0 ? t('offer.expired') : t('offer.expiresIn', { time: r.label })}
      </Txt>
    </View>
  );
}

/* ── Carte demande ── */
export function RequestCard({ r, state, offersCount, onPress }: {
  r: TransitRequest; state: RequestState; offersCount?: number; onPress: () => void;
}) {
  const { colors } = useTheme();
  const { t, lang } = useLang();
  const completedSteps = doneCount(r);
  const currentStep = r.steps.find((s) => s.status !== 'done')?.id ?? STEP_IDS[STEP_IDS.length - 1];
  return (
    <Card onPress={onPress}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <Txt w="extra" size={14} color={colors.blue}>{r.ref}</Txt>
        <RequestStateBadge state={state} />
      </View>
      <Txt w="bold" size={15} style={{ marginTop: 8 }} numberOfLines={2}>{r.description}</Txt>
      <Txt size={12.5} color={colors.textSec} style={{ marginTop: 4 }} numberOfLines={1}>
        {t('requests.route', { from: t(`places.${r.originPlace}`), to: t(`places.${r.destination}`) })}
      </Txt>
      {state === 'inProgress' && (
        <View style={{ marginTop: 8, gap: 5 }}>
          <Txt size={11.5} color={colors.textSec}>{t('requests.currentStep', { current: currentStep, total: STEP_IDS.length })}</Txt>
          <View style={{ height: 3, borderRadius: 2, backgroundColor: colors.fieldBg, overflow: 'hidden' }}>
            <View style={{ width: `${(completedSteps / STEP_IDS.length) * 100}%`, height: 3, backgroundColor: colors.blue }} />
          </View>
        </View>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 }}>
        <Txt size={11.5} color={colors.textMuted}>{formatDate(r.createdAt, lang)}</Txt>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {offersCount !== undefined && offersCount > 0 && (
            <Txt w="bold" size={12} color={colors.blue}>{t('requests.offersCount', { count: offersCount })}</Txt>
          )}
          <Chevron />
        </View>
      </View>
    </Card>
  );
}

/* ── Carte offre ── */
export function OfferCard({ o, state, best, fastest, onChoose }: {
  o: Offer; state: OfferState; best?: boolean; fastest?: boolean; onChoose?: () => void;
}) {
  const { colors } = useTheme();
  const { t, lang } = useLang();
  const now = useNow(1000);
  const effectiveState: OfferState = state === 'pending' && now > new Date(o.expiresAt).getTime() ? 'expired' : state;
  const accent = effectiveState === 'selected' ? colors.ok : undefined;
  return (
    <Card accent={accent} style={{ gap: 10, opacity: effectiveState === 'rejected' || effectiveState === 'expired' ? 0.8 : 1 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Txt w="extra" size={15}>{o.proName}</Txt>
          <View style={{ flexDirection: 'row', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
            {o.proVerified && <Badge tone="ok" label={t('offer.verified')} />}
            {best && effectiveState === 'pending' && <Badge tone="ok" label={t('offer.bestPrice')} />}
            {fastest && effectiveState === 'pending' && <Badge tone="blue" label={t('offer.fastest')} />}
            {effectiveState !== 'pending' && <OfferStateBadge state={effectiveState} />}
          </View>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Txt w="extra" size={20} color={colors.blue}>{formatMoney(o.price, lang)} {t('app.currency')}</Txt>
          <Txt size={12} color={colors.textSec}>{t('offer.days', { count: o.days })}</Txt>
        </View>
      </View>

      {effectiveState === 'pending' && <Countdown expiresAt={o.expiresAt} />}

      {o.fees.length > 0 && (
        <View style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 8 }}>
          <Txt w="bold" size={12} color={colors.textSec}>{t('offer.fees')}</Txt>
          {o.fees.map((f, i) => (
            <Row key={i} label={f.labelKey ? t(f.labelKey) : f.label} value={`${formatMoney(f.amount, lang)} ${t('app.currency')}`} />
          ))}
        </View>
      )}

      {o.included.length > 0 && (
        <View style={{ gap: 4 }}>
          <Txt w="bold" size={12} color={colors.ok}>{t('offer.included')}</Txt>
          {o.included.map((k) => (
            <View key={k} style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
              <Check size={14} color={colors.ok} />
              <Txt size={12.5}>{t(`services.${k}`)}</Txt>
            </View>
          ))}
        </View>
      )}
      {o.excluded.length > 0 && (
        <View style={{ gap: 4 }}>
          <Txt w="bold" size={12} color={colors.danger}>{t('offer.excluded')}</Txt>
          {o.excluded.map((k) => (
            <Txt key={k} size={12.5} color={colors.textSec}>• {t(`services.${k}`)}</Txt>
          ))}
        </View>
      )}
      {o.extraDoc && <Row label={t('offer.extraDocument')} value={o.extraDoc.name} />}
      {!!(o.notesKey || o.notes) && (
        <View>
          <Txt w="bold" size={12} color={colors.textSec}>{t('offer.notes')}</Txt>
          <Txt size={12.5}>{o.notesKey ? t(o.notesKey) : o.notes}</Txt>
        </View>
      )}

      <ContactCard title={t('contact.proTitle')} name={o.proName} phone={o.proPhone} email={o.proEmail} />

      {onChoose && effectiveState === 'pending' && <Button label={t('offer.choose')} onPress={onChoose} small />}
    </Card>
  );
}

/* ── Coordonnées ── */
export function ContactCard({ title, name, phone, email }: { title: string; name: string; phone: string; email: string }) {
  const { colors } = useTheme();
  const { t } = useLang();
  return (
    <View style={{ backgroundColor: colors.okSoft, borderRadius: 16, padding: 12, gap: 8 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Txt w="extra" size={13.5} color={colors.ok}>{title}</Txt>
        <Badge tone="ok" label={t('contact.unlocked')} />
      </View>
      <Txt w="bold" size={14}>{name}</Txt>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Pressable
          onPress={() => openLink(`tel:+${phone.replace(/^\+/, '')}`)}
          style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.surfaceElevated, padding: 10, borderRadius: 12 }}
        >
          <Phone size={16} color={colors.blue} />
          <Txt w="semibold" size={12.5} numberOfLines={1} style={{ flex: 1 }}>{phone}</Txt>
        </Pressable>
        <Pressable
          onPress={() => openLink(`mailto:${email}`)}
          style={{ flex: 1.3, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.surfaceElevated, padding: 10, borderRadius: 12 }}
        >
          <Mail size={16} color={colors.blue} />
          <Txt w="semibold" size={12.5} numberOfLines={1} style={{ flex: 1 }}>{email}</Txt>
        </Pressable>
      </View>
    </View>
  );
}

/* ── Bouton WhatsApp (consultation gratuite) ── */
export function WhatsAppButton({ topicKey = 'whatsapp.topicConsult', refCode, label, small, iconOnly }: {
  topicKey?: string; refCode?: string; label?: string; small?: boolean; iconOnly?: boolean;
}) {
  const { settings } = useApp();
  const { t, lang } = useLang();
  const toast = useToast();
  const open = async () => {
        const hour = new Date().getHours();
        if (hour < settings.whatsappOpenHour || hour >= settings.whatsappCloseHour) {
          toast.show(t('whatsapp.closedHours', { open: settings.whatsappOpenHour, close: settings.whatsappCloseHour }), undefined, 'info');
        }
        const message = formatWhatsAppMessage(lang, refCode, t(topicKey), {
          language: t('whatsapp.languageLabel'),
          reference: t('whatsapp.referenceLabel'),
          subject: t('whatsapp.subjectLabel'),
          languageNames: {
            fr: t('whatsapp.languageFr'), ar: t('whatsapp.languageAr'), en: t('whatsapp.languageEn'),
          },
        });
        const ok = await openWhatsApp(settings.whatsappNumber, message);
        if (!ok) toast.show(t('toast.whatsappError'), undefined, 'error');
  };
  if (iconOnly) {
    return (
      <Pressable
        onPress={open} accessibilityRole="button" accessibilityLabel={label ?? t('whatsapp.consult')}
        style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: '#25D366', alignItems: 'center', justifyContent: 'center', elevation: 4 }}
      >
        <MessageCircle size={24} color="#FFFFFF" />
      </Pressable>
    );
  }
  return (
    <Button
      variant="whatsapp"
      small={small}
      icon={<MessageCircle size={18} color="#FFFFFF" />}
      label={label ?? t('whatsapp.consult')}
      onPress={open}
    />
  );
}

export function WhatsAppFab({ topicKey = 'whatsapp.topicConsult', refCode }: { topicKey?: string; refCode?: string }) {
  return <WhatsAppButton topicKey={topicKey} refCode={refCode} iconOnly />;
}

/* ── Les 11 étapes ── */
export function StepsList({ r, editable, onEdit, onPay }: {
  r: TransitRequest;
  /** Transitaire sélectionné : peut modifier les étapes (sauf l'étape 7, automatique). */
  editable?: boolean;
  onEdit?: (stepId: number) => void;
  /** Client : paiement en ligne de l'étape 7. */
  onPay?: () => void;
}) {
  const { colors } = useTheme();
  const { t, lang } = useLang();
  const { settings, offers } = useApp();
  const selectedOffer = offers.find((offer) => offer.id === r.selectedOfferId);
  const feeAmount = r.feeAmount ?? (selectedOffer ? computeFee(settings.fee, selectedOffer.price) : settings.fee.fixedTnd);
  const done = doneCount(r);
  return (
    <View style={{ gap: 10 }}>
      <Txt size={12.5} color={colors.textSec}>{t('requests.progress', { done, total: STEP_IDS.length })}</Txt>
      <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.fieldBg, overflow: 'hidden' }}>
        <View style={{ width: `${(done / STEP_IDS.length) * 100}%`, height: 8, backgroundColor: colors.ok, borderRadius: 4 }} />
      </View>
      {r.steps.map((s) => {
        const locked = s.id === FEE_STEP;
        const canEdit = !!editable && !locked && !!onEdit;
        const tone: Tone = s.status === 'done' ? 'ok' : s.status === 'doing' ? 'blue' : 'muted';
        const circle = s.status === 'done' ? colors.ok : s.status === 'doing' ? colors.blue : colors.fieldBorder;
        const wrapperStyle = {
          flexDirection: 'row' as const, gap: 12, padding: 12, borderRadius: 16, borderWidth: 1,
          borderColor: s.status === 'doing' ? colors.blue : colors.border, backgroundColor: colors.surface,
        };
        const content = (
          <>
            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: circle, alignItems: 'center', justifyContent: 'center' }}>
              {s.status === 'done' ? <Check size={18} color="#FFFFFF" /> : <Txt w="bold" size={13} color={s.status === 'doing' ? '#FFFFFF' : colors.textSec}>{s.id}</Txt>}
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <Txt w="bold" size={13.5}>{t(`steps.name.${s.id}`)}</Txt>
              {/* Step 7 is the client's online payment, 8 and 9 are paid by the client; the forwarder handles the rest. */}
              <Txt size={11.5} color={colors.textSec}>{t('steps.who', { who: t(s.id === FEE_STEP || OFFPLATFORM_STEPS.includes(s.id) ? 'steps.whoClient' : 'steps.whoPro') })}</Txt>
              <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <Badge tone={tone} label={t(`steps.${s.status}`)} />
                {s.id === RESULT_STEP && s.result && (
                  <Badge tone={s.result === 'rejete' ? 'danger' : 'warn'} label={t(s.result === 'rejete' ? 'steps.resultRejete' : 'steps.resultProvisoire')} />
                )}
                {locked && <Lock size={13} color={colors.textMuted} />}
                {!!s.date && <Txt size={11} color={colors.textMuted}>{t('steps.lastUpdated', { date: formatDate(s.date, lang) })}</Txt>}
              </View>
              {!!s.note && <Txt size={12.5} color={colors.textSec}>“{s.note}”</Txt>}
              {locked && (
                <Txt size={11.5} color={colors.textMuted}>
                  {r.paid ? t('steps.paidRef', { fee: feeAmount, ref: r.payRef ?? '' }) : t('steps.hintFee')}
                </Txt>
              )}
              {OFFPLATFORM_STEPS.includes(s.id) && <Txt size={11.5} color={colors.textMuted}>{t('steps.hintOffPlatform')}</Txt>}
              {locked && !r.paid && onPay && (
                <Button
                  small
                  label={t('steps.payOnline', { fee: feeAmount })}
                  icon={<CreditCard size={16} color="#FFFFFF" />}
                  onPress={onPay}
                  style={{ marginTop: 6 }}
                />
              )}
            </View>
            {canEdit && <Chevron />}
          </>
        );
        return (
          canEdit ? (
            <Pressable key={s.id} onPress={() => onEdit!(s.id)} style={wrapperStyle}>{content}</Pressable>
          ) : (
            <View key={s.id} style={wrapperStyle}>{content}</View>
          )
        );
      })}
    </View>
  );
}

