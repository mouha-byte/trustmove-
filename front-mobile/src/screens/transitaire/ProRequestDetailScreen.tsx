import React, { useEffect, useState } from 'react';
import { getDocumentDownloadUrl } from '../../api/realApi';
import { openLink } from '../../utils/whatsapp';
import { View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Send, Hourglass } from 'lucide-react-native';
import type { RootStackParamList } from '../../navigation/types';
import { Screen, Header, Card, Row, Section, Button, Sheet, Segmented, Input, Empty, Loading } from '../../components/ui';
import { Txt } from '../../components/Txt';
import { ContactCard, OfferCard, RequestStateBadge, StepsList } from '../../components/domain';
import { useLang } from '../../hooks/useLang';
import { usePlaces } from '../../data/places';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { useToast } from '../../store/Toast';
import { ApiError, apiClient } from '../../api';
import { FEE_STEP, OFFPLATFORM_STEPS, RESULT_STEP } from '../../data/options';
import { formatDate, formatMoney, nextStepFor, offerState, requestState } from '../../utils/derive';
import type { StepResult, StepStatus, TransitRequest } from '../../types';

export function ProRequestDetailScreen({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'ProRequestDetail'>) {
  const { t, lang } = useLang();
  const places = usePlaces();
  const { colors } = useTheme();
  const { available, requests, offers, updateStep, dataLoading, dataError, refreshData } = useApp();
  const toast = useToast();
  const r = requests.find((x) => x.id === route.params.id) ?? available.find((x) => x.id === route.params.id);
  const mine = offers.find((o) => o.requestId === route.params.id);

  const [editId, setEditId] = useState<number | null>(null);
  const [status, setStatus] = useState<StepStatus>('todo');
  const [result, setResult] = useState<StepResult | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [detailDoc, setDetailDoc] = useState<TransitRequest['doc']>(null);

  // The list endpoint omits `documents`; fetch the detail once to surface the
  // request document when the backend provides it (dependency D-C).
  const requestId = route.params.id;
  useEffect(() => {
    let active = true;
    apiClient
      .getTransit(requestId)
      .then((full) => { if (active) setDetailDoc(full.doc); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [requestId]);

  const openDocument = async (id: string) => {
    try {
      const url = await getDocumentDownloadUrl(id);
      if (!url) throw new Error('empty url');
      await openLink(url);
    } catch {
      toast.show(t('errors.generic'), undefined, 'error');
    }
  };

  // Show loading state only while there is nothing to display yet: a
  // background refresh (after choosing an offer, pull-to-refresh, ...) must
  // not blank the screen or close an open sheet.
  if (dataLoading && !r) {
    return (
      <Screen>
        <Header title={t('proRequests.title')} onBack={() => navigation.goBack()} />
        <Loading label={t('common.loading')} />
      </Screen>
    );
  }

  // Show error state with retry option
  if (dataError && !r) {
    return (
      <Screen>
        <Header title={t('proRequests.title')} onBack={() => navigation.goBack()} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
          <Hourglass size={30} color={colors.danger} />
          <Txt size={13} color={colors.danger}>{t(`errors.${dataError}`)}</Txt>
          <Button
            small
            variant="secondary"
            label={t('common.retry')}
            onPress={() => refreshData().catch(() => undefined)}
          />
        </View>
      </Screen>
    );
  }

  if (!r) {
    return (
      <Screen>
        <Header title={t('proRequests.title')} onBack={() => navigation.goBack()} />
        <Empty icon={<Hourglass size={30} color={colors.blue} />} title={t('errors.notFound')} />
      </Screen>
    );
  }

  const state = requestState(r, mine ? [mine] : []);
  const oState = mine ? offerState(mine, r) : null;
  const nextStep = nextStepFor('transitaire', r);
  const isMine = oState === 'selected';
  const step = editId ? r.steps.find((s) => s.id === editId) : null;

  const openEdit = (id: number) => {
    const s = r.steps.find((x) => x.id === id)!;
    setEditId(id);
    setStatus(s.status === 'todo' ? 'doing' : s.status);
    setResult(s.result);
    setNote(s.note);
  };

  const save = async () => {
    if (!editId) return;
    const original = r.steps.find((s) => s.id === editId);
    const effectiveResult = editId === RESULT_STEP ? result : null;
    if (editId === RESULT_STEP && status === 'done' && !effectiveResult) {
      toast.show(t('errors.resultRequired'), undefined, 'error');
      return;
    }
    const changed = !!original && (
      original.status !== status ||
      original.note !== note ||
      (original.result ?? null) !== (effectiveResult ?? null)
    );
    // Nothing changed: close silently, never report a false success.
    if (!changed) { setEditId(null); return; }
    setBusy(true);
    try {
      await updateStep(r.id, editId, { status, note, result: effectiveResult });
      toast.show(t('toast.stepSaved', { id: editId }), t('toast.stepSavedSub'));
      setEditId(null);
    } catch (x) {
      toast.show(t(`errors.${x instanceof ApiError ? x.code : 'generic'}`), undefined, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Header
        title={r.ref} subtitle={t('requests.createdAt', { date: formatDate(r.createdAt, lang) })}
        onBack={() => navigation.goBack()} right={isMine ? <RequestStateBadge state={state} /> : undefined}
      />

      <Card style={{ gap: 4 }}>
        <Txt w="extra" size={15}>{r.description}</Txt>
        <Txt size={12.5} color={colors.textSec} style={{ marginBottom: 6 }}>
          {t('requests.route', { from: places.label(r.originPlace), to: places.label(r.destination) })}
        </Txt>
        <Row label={t('requests.quantity')} value={`${formatMoney(r.quantity, lang)} ${t(`units.${r.unit}`)}`} />
        <Row label={t('requests.value')} value={`${formatMoney(r.value, lang)} ${r.currency}`} />
        {!!r.invoiceNumber && <Row label={t('requests.invoiceNumber')} value={r.invoiceNumber} />}
        {!!r.supplierName && <Row label={t('requests.supplierName')} value={r.supplierName} />}
        {!!r.invoiceDate && <Row label={t('requests.invoiceDate')} value={r.invoiceDate} />}
        <Row label={t('requests.document')} value={(detailDoc ?? r.doc) ? (detailDoc ?? r.doc)!.name : t('requests.noDocument')} />
        {!!(detailDoc ?? r.doc)?.id && (
          <Button small variant="secondary" label={t('doc.open')} onPress={() => openDocument((detailDoc ?? r.doc)!.id!)} />
        )}
      </Card>

      {/* Cahier §7.1.4 : coordonnées du client masquées tant que l'offre n'est pas choisie. */}
      <View style={{ marginTop: 14 }}>
        {isMine ? (
          <ContactCard title={t('contact.clientTitle')} name={r.clientContact?.name ?? ''} phone={r.clientContact?.phone ?? ''} email={r.clientContact?.email ?? ''} />
        ) : (
          <Card><Txt size={12.5} color={colors.textSec}>{t('contact.hiddenClient')}</Txt></Card>
        )}
      </View>

      {!mine && !r.selectedOfferId && (
        <View style={{ marginTop: 16, gap: 8 }}>
          <Txt size={12} color={colors.textMuted}>{t('proRequests.validity')}</Txt>
          <Button label={t('proRequests.makeOffer')} icon={<Send size={18} color="#FFFFFF" />} onPress={() => navigation.navigate('OfferForm', { id: r.id })} />
        </View>
      )}

      {mine && oState && (
        <Section title={t('proRequests.myOffer')}>
          <OfferCard o={mine} state={oState} />
        </Section>
      )}

      {isMine && (
        <>
        {state !== 'completed' && nextStep.role === 'transitaire' && (
          <Card style={{ marginTop: 14, gap: 6 }}>
            <Txt w="bold" size={14}>{t('nextStep.title')}</Txt>
            <Txt size={13} color={colors.textSec}>
              {t('nextStep.pro', { step: nextStep.stepId, name: t(`steps.name.${nextStep.stepId}`) })}
            </Txt>
          </Card>
        )}
        <Section title={t('proRequests.fileTitle', { ref: r.ref })}>
          <Txt size={12.5} color={colors.textSec}>{t('steps.editHint')}</Txt>
          <StepsList r={r} editable onEdit={openEdit} />
          {state === 'completed' && <Txt w="bold" size={14} color={colors.ok} align="center">{t('proRequests.fileDone')}</Txt>}
        </Section>
        </>
      )}

      <Sheet visible={!!step} onClose={() => setEditId(null)} title={step ? t('steps.editTitle', { id: step.id, name: t(`steps.name.${step.id}`) }) : ''}>
        {step && (
          <>
            {OFFPLATFORM_STEPS.includes(step.id) && <Txt size={12.5} color={colors.textSec}>{t('steps.offPlatformSheet')}</Txt>}
            {step.id === FEE_STEP && <Txt size={12.5} color={colors.textSec}>{t('errors.stepLocked')}</Txt>}
            <View style={{ gap: 6 }}>
              <Txt w="semibold" size={13} color={colors.textSec}>{t('steps.stateLabel')}</Txt>
              <Segmented<StepStatus>
                value={status} onChange={setStatus}
                options={[{ id: 'doing', label: t('steps.doing') }, { id: 'done', label: t('steps.done') }]}
              />
            </View>
            {step.id === RESULT_STEP && (
              <View style={{ gap: 6 }}>
                <Txt w="semibold" size={13} color={colors.textSec}>{t('steps.resultLabel')}</Txt>
                <Segmented<StepResult>
                  value={result ?? ('' as StepResult)} onChange={setResult}
                  options={[{ id: 'provisoire', label: t('steps.resultProvisoire') }, { id: 'rejete', label: t('steps.resultRejete') }]}
                />
              </View>
            )}
            <Input
              label={step.id === RESULT_STEP ? t('steps.reasonPlaceholder') : t('steps.noteLabel')}
              value={note} onChangeText={setNote} multiline placeholder={t('steps.notePlaceholder')}
            />
            <Button label={t('common.save')} onPress={save} loading={busy} />
          </>
        )}
      </Sheet>
    </Screen>
  );
}
