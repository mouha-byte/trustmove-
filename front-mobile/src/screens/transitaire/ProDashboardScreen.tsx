import React, { useEffect } from 'react';
import { RefreshControl, View } from 'react-native';
import { Sparkles } from 'lucide-react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { RootStackParamList, TabParamList } from '../../navigation/types';
import { Screen, Header, Card, Row, Section, Button, Loading } from '../../components/ui';
import { Txt } from '../../components/Txt';
import { NotifBell } from '../../components/NotifBell';
import { VerificationBadge } from '../../components/domain';
import { VerificationGate } from '../../components/VerificationGate';
import { useLang } from '../../hooks/useLang';
import { usePlaces } from '../../data/places';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { offerState, requestState } from '../../utils/derive';

export function ProDashboardScreen({ navigation }: BottomTabScreenProps<TabParamList, 'ProDashboard'>) {
  const { t } = useLang();
  const places = usePlaces();
  const { colors } = useTheme();
  const { user, available, offers, requests, dataLoading, dataError, refreshData, refreshAuth } = useApp();
  const stackNavigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const pro = user?.pro;
  const approved = pro?.status === 'approved';

  // La décision de l'administrateur arrive par le serveur : tant que le compte
  // n'est pas approuvé, on relit le profil toutes les 30 s.
  useEffect(() => {
    if (approved) return;
    const timer = setInterval(() => { refreshAuth().catch(() => undefined); }, 30000);
    return () => clearInterval(timer);
  }, [approved, refreshAuth]);

  // Compte tout juste approuvé : on recharge les demandes disponibles.
  const wasApproved = React.useRef(approved);
  useEffect(() => {
    if (approved && !wasApproved.current) refreshData().catch(() => undefined);
    wasApproved.current = approved;
  }, [approved, refreshData]);

  const chosen = offers.filter((o) => offerState(o, requests.find((r) => r.id === o.requestId)) === 'selected');
  const files = requests.filter((r) => chosen.some((o) => o.id === r.selectedOfferId));
  const completed = files.filter((r) => requestState(r, offers) === 'completed').length;
  const inProgress = files.length - completed;
  const activeFile = files.find((r) => requestState(r, offers) !== 'completed');
  const completedFile = files.find((r) => requestState(r, offers) === 'completed');
  const hasPendingOffer = offers.some((o) => offerState(o, requests.find((r) => r.id === o.requestId)) === 'pending');

  const nextAction = activeFile
    ? {
        title: t('dashboard.nextFileTitle'),
        text: t('dashboard.nextFileText'),
        button: t('dashboard.nextOpenFile'),
        onPress: () => stackNavigation.navigate('ProRequestDetail', { id: activeFile.id }),
      }
    : available[0]
      ? {
          title: t('dashboard.nextRequestTitle'),
          text: t('dashboard.nextRequestText'),
          button: t('dashboard.nextReviewRequest'),
          onPress: () => stackNavigation.navigate('ProRequestDetail', { id: available[0].id }),
        }
      : hasPendingOffer
        ? {
            title: t('dashboard.nextOfferTitle'),
            text: t('dashboard.nextOfferText'),
            button: t('dashboard.nextViewActivity'),
            onPress: () => navigation.navigate('ProRequests', { initialSegment: 'offers' }),
          }
        : completedFile
          ? {
              title: t('dashboard.nextCompletedTitle'),
              text: t('dashboard.nextCompletedText'),
              button: t('dashboard.nextViewFile'),
              onPress: () => stackNavigation.navigate('ProRequestDetail', { id: completedFile.id }),
            }
          : {
              title: t('dashboard.nextEmptyTitle'),
              text: t('dashboard.nextEmptyText'),
              button: t('dashboard.nextViewRequests'),
              onPress: () => navigation.navigate('ProRequests'),
            };

  const stats = [
    { label: t('dashboard.available'), v: available.length, c: colors.blue },
    { label: t('dashboard.sent'), v: offers.length, c: colors.warn },
    { label: t('dashboard.chosen'), v: chosen.length, c: colors.ok },
    { label: t('dashboard.inProgress'), v: inProgress, c: colors.blue },
    { label: t('dashboard.completed'), v: completed, c: colors.ok },
  ];

  return (
    <Screen
      tabBar
      refreshControl={
        <RefreshControl
          refreshing={dataLoading}
          onRefresh={() => { if (!dataLoading) Promise.all([refreshAuth(), refreshData()]).catch(() => undefined); }}
          tintColor={colors.blue}
          colors={[colors.blue]}
          progressBackgroundColor={colors.surfaceElevated}
        />
      }
    >
      <Header title={t('dashboard.title')} subtitle={user?.name} right={<NotifBell />} />
      {dataError && (
        <Card style={{ marginBottom: 12, gap: 10 }}>
          <Txt size={13} color={colors.danger}>{t(`errors.${dataError}`)}</Txt>
          <Button
            small
            variant="secondary"
            label={t('common.retry')}
            loading={dataLoading}
            onPress={() => { refreshData().catch(() => undefined); }}
          />
        </Card>
      )}
      {dataLoading && !dataError && <Loading label={t('common.loading')} />}
      {!approved ? (
        <VerificationGate />
      ) : (
        <>
          <Card style={{ marginBottom: 14, gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <Sparkles size={16} color={colors.blue} />
              <Txt w="extra" size={12} color={colors.blue}>{t('dashboard.nextTitle')}</Txt>
            </View>
            <Txt w="bold" size={15}>{nextAction.title}</Txt>
            <Txt size={12.5} color={colors.textSec}>{nextAction.text}</Txt>
            <Button small label={nextAction.button} onPress={nextAction.onPress} />
          </Card>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {stats.map((s) => (
              <Card key={s.label} style={{ width: '48%', gap: 4 }}>
                <Txt w="extra" size={28} color={s.c}>{s.v}</Txt>
                <Txt size={12} color={colors.textSec}>{s.label}</Txt>
              </Card>
            ))}
          </View>
          <Section title={t('dashboard.company')} right={<VerificationBadge status="approved" />}>
            <Card>
              <Row label={t('pro.company')} value={pro?.company ?? ''} />
              <Row label={t('dashboard.operations')} value={(pro?.operations ?? []).map((o) => t(o === 'import' ? 'pro.opImport' : 'pro.opExport')).join(' · ')} />
              <Row
                label={t('dashboard.zones')}
                value={(pro?.zones ?? []).map(places.zoneLabel).join(' · ')}
              />
              <Row
                label={t('pro.services')}
                value={(pro?.services ?? []).map((service) => t(`services.${service}`)).join(' · ')}
              />
            </Card>
          </Section>
        </>
      )}
    </Screen>
  );
}
