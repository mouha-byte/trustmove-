import React, { useState } from 'react';
import { View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Hourglass, Sparkles } from 'lucide-react-native';
import type { RootStackParamList } from '../../navigation/types';
import { Screen, Header, Card, Row, Section, Sheet, Button, Empty } from '../../components/ui';
import { Txt } from '../../components/Txt';
import { OfferCard, RequestStateBadge, StepsList, WhatsAppFab, ContactCard } from '../../components/domain';
import { useLang } from '../../hooks/useLang';
import { usePlaces } from '../../data/places';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { useToast } from '../../store/Toast';
import { ApiError } from '../../api';
import { nextStepFor, offerState, requestState, formatDate, computeFee, formatMoney } from '../../utils/derive';
import { FEATURES } from '../../config/features';

export function RequestDetailScreen({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'RequestDetail'>) {
  const { t, lang } = useLang();
  const places = usePlaces();
  const { colors } = useTheme();
  const { requests, offers, chooseOffer, devGenerateOffers, dataLoading, dataError, refreshData, settings } = useApp();

  // Les offres arrivent du serveur pendant que le client attend : on recharge à
  // l'ouverture de la demande puis toutes les 30 s.
  React.useEffect(() => {
    const reload = () => { refreshData().catch(() => undefined); };
    reload();
    const timer = setInterval(reload, 30000);
    return () => clearInterval(timer);
  }, [refreshData]);
  const toast = useToast();
  const r = requests.find((x) => x.id === route.params.id);
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Show loading state only while there is nothing to display yet: a
  // background refresh (after choosing an offer, pull-to-refresh, ...) must
  // not blank the screen or close an open sheet.
  if (dataLoading && !r) {
    return (
      <Screen>
        <Header title={t('requests.title')} onBack={() => navigation.goBack()} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <Hourglass size={30} color={colors.blue} />
          <Txt size={12} color={colors.textSec}>{t('common.loading')}</Txt>
        </View>
      </Screen>
    );
  }

  // Show error state with retry option
  if (dataError && !r) {
    return (
      <Screen>
        <Header title={t('requests.title')} onBack={() => navigation.goBack()} />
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
        <Header title={t('requests.title')} onBack={() => navigation.goBack()} />
        <Empty icon={<Hourglass size={30} color={colors.blue} />} title={t('errors.notFound')} />
      </Screen>
    );
  }

  const myOffers = offers.filter((o) => o.requestId === r.id);
  const state = requestState(r, myOffers);
  const chosen = myOffers.find((o) => o.id === r.selectedOfferId);
  const nextStep = chosen ? nextStepFor('client', r) : null;
  const others = myOffers.filter((o) => o.id !== r.selectedOfferId);
  const live = myOffers.filter((o) => offerState(o, r) === 'pending');
  const bestPrice = live.length ? Math.min(...live.map((o) => o.price)) : null;
  const fastest = live.length ? Math.min(...live.map((o) => o.days)) : null;
  const pickOffer = myOffers.find((o) => o.id === pick);

  const confirm = async () => {
    if (!pick) return;
    setBusy(true);
    try {
      await chooseOffer(pick);
      toast.show(t('toast.offerChosen'), t('toast.offerChosenSub'));
      setPick(null);
    } catch (x) {
      toast.show(t(`errors.${x instanceof ApiError ? x.code : 'generic'}`), undefined, 'error');
      setPick(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen floatingAction={<WhatsAppFab refCode={r.ref} />}>
      <Header title={r.ref} subtitle={t('requests.createdAt', { date: formatDate(r.createdAt, lang) })} onBack={() => navigation.goBack()} right={<RequestStateBadge state={state} />} />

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
        <Row label={t('requests.document')} value={r.doc ? r.doc.name : t('requests.noDocument')} />
      </Card>

      {state === 'awaiting' && (
        <Card style={{ marginTop: 14, alignItems: 'center', gap: 8 }}>
          <Hourglass size={28} color={colors.warn} />
          <Txt w="bold" size={15}>{t('requests.awaitingTitle')}</Txt>
          <Txt size={13} color={colors.textSec} align="center">{t('requests.awaitingText')}</Txt>
          {FEATURES.devTools && (
            <Button
              small variant="secondary" label={t('dev.generateOffers')} icon={<Sparkles size={16} color={colors.blue} />}
              onPress={() => devGenerateOffers(r.id)}
            />
          )}
        </Card>
      )}

      {!chosen && myOffers.length > 0 && (
        <Section title={t('requests.offersReceived', { count: myOffers.length })}>
          {myOffers.map((o) => (
            <OfferCard
              key={o.id} o={o} state={offerState(o, r)}
              best={live.length > 1 && o.price === bestPrice && offerState(o, r) === 'pending'}
              fastest={live.length > 1 && o.days === fastest && offerState(o, r) === 'pending'}
              onChoose={() => setPick(o.id)}
            />
          ))}
        </Section>
      )}

      {chosen && (
        <>
          <Section title={t('requests.chosenOffer')}>
            <OfferCard o={chosen} state="selected" />
          </Section>
          {state !== 'completed' && nextStep?.role === 'client' && (
            <Card style={{ marginTop: 14, gap: 6 }}>
              <Txt w="bold" size={14}>{t('nextStep.title')}</Txt>
              <Txt size={13} color={colors.textSec}>{t(`nextStep.${nextStep.action}`)}</Txt>
            </Card>
          )}
          <Section title={t('requests.followTitle', { count: r.steps.length })}>
            <StepsList r={r} onPay={() => navigation.navigate('Payment', { id: r.id })} />
          </Section>
          {others.length > 0 && (
            <Section title={t('requests.otherOffers', { count: others.length })}>
              {others.map((o) => (
                <OfferCard key={o.id} o={o} state="rejected" />
              ))}
            </Section>
          )}
        </>
      )}

      <Sheet visible={!!pickOffer} onClose={() => setPick(null)} title={t('offer.chooseTitle')}>
        {pickOffer && (
          <>
            <Txt size={13.5} color={colors.textSec}>{t('offer.chooseText')}</Txt>
            <Row label={pickOffer.proName} value={`${formatMoney(pickOffer.price, lang)} ${t('app.currency')}`} />
            <Row label={t('offer.trustMoveFee')} value={`${formatMoney(computeFee(settings.fee, pickOffer.price), lang)} ${t('app.currency')}`} />
            <Button small variant="ghost" label={t('offer.faq')} onPress={() => { setPick(null); navigation.navigate('Support'); }} />
            <Button label={t('common.confirm')} onPress={confirm} loading={busy} />
            <Button label={t('common.cancel')} variant="ghost" onPress={() => setPick(null)} />
          </>
        )}
      </Sheet>
    </Screen>
  );
}
