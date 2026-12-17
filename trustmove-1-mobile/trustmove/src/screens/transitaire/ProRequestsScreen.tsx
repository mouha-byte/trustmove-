import React, { useEffect, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { FolderOpen, Inbox, Send } from 'lucide-react-native';
import type { RootStackParamList, TabParamList } from '../../navigation/types';
import { Screen, Header, Segmented, Empty, Card, Button, Loading, useScreenBottomPadding } from '../../components/ui';
import { Txt } from '../../components/Txt';
import { NotifBell } from '../../components/NotifBell';
import { Chevron, Countdown, OfferStateBadge, RequestCard } from '../../components/domain';
import { VerificationGate } from '../../components/VerificationGate';
import { useLang } from '../../hooks/useLang';
import { useNow } from '../../hooks/useNow';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { offerState, requestState, formatMoney } from '../../utils/derive';
import type { Offer, TransitRequest } from '../../types';

type Seg = 'requests' | 'offers' | 'files';

/** Compact offer row with a live 24 h countdown; re-renders each second so the
 *  badge flips from pending to expired without extra API calls. */
function OfferRow({ o, r, onPress }: { o: Offer; r: TransitRequest | undefined; onPress: () => void }) {
  const { colors } = useTheme();
  const { t, lang } = useLang();
  const now = useNow(1000);
  const st = offerState(o, r, now);
  return (
    <Card onPress={onPress} style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Txt w="extra" size={14} color={colors.blue}>{r?.ref}</Txt>
        <OfferStateBadge state={st} />
      </View>
      <Txt w="bold" size={14} numberOfLines={1}>{r?.description}</Txt>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Txt w="extra" size={16}>{formatMoney(o.price, lang)} {t('app.currency')}</Txt>
        <Chevron />
      </View>
      {st === 'pending' && <Countdown expiresAt={o.expiresAt} />}
    </Card>
  );
}

export function ProRequestsScreen({ route, navigation }: BottomTabScreenProps<TabParamList, 'ProRequests'>) {
  const { t, lang } = useLang();
  const { colors } = useTheme();
  const { user, available, offers, requests, dataLoading, dataError, refreshData } = useApp();
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [seg, setSeg] = useState<Seg>(route.params?.initialSegment ?? 'requests');
  const approved = user?.pro?.status === 'approved';

  useEffect(() => {
    const initialSegment = route.params?.initialSegment;
    if (!initialSegment) return;
    setSeg(initialSegment);
    navigation.setParams({ initialSegment: undefined });
  }, [navigation, route.params?.initialSegment]);

  const files = requests.filter((r) => offers.some((o) => o.id === r.selectedOfferId));
  const bottomPad = useScreenBottomPadding(true);

  const segData: (TransitRequest | Offer)[] =
    seg === 'requests' ? available : seg === 'offers' ? offers : files;

  const emptyFor = (s: Seg) =>
    s === 'requests'
      ? { icon: <Inbox size={30} color={colors.blue} />, title: t('proRequests.emptyRequests'), text: t('proRequests.emptyRequestsText') }
      : s === 'offers'
        ? { icon: <Send size={30} color={colors.blue} />, title: t('proRequests.emptyOffers'), text: t('proRequests.emptyOffersText') }
        : { icon: <FolderOpen size={30} color={colors.blue} />, title: t('proRequests.emptyFiles'), text: t('proRequests.emptyFilesText') };

  const refreshControl = (
    <RefreshControl
      refreshing={dataLoading}
      onRefresh={() => { if (!dataLoading) refreshData().catch(() => undefined); }}
      tintColor={colors.blue}
      colors={[colors.blue]}
      progressBackgroundColor={colors.surfaceElevated}
    />
  );

  return (
    // Unapproved providers get the short VerificationGate in the default
    // scrollable Screen; approved providers get a virtualized FlatList.
    <Screen scroll={!approved} tabBar refreshControl={approved ? undefined : refreshControl}>
      {!approved ? (
        <>
          <Header title={t('proRequests.title')} right={<NotifBell />} />
          <VerificationGate />
        </>
      ) : (
        <FlatList
          style={{ flex: 1 }}
          data={segData}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingTop: 8, paddingBottom: bottomPad }}
          refreshControl={refreshControl}
          ListHeaderComponent={
            <View style={{ gap: 12, marginBottom: 12 }}>
              <Header title={t('proRequests.title')} right={<NotifBell />} />
              {dataError && (
                <Card style={{ gap: 10 }}>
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
              <Segmented<Seg>
                value={seg}
                onChange={setSeg}
                options={[
                  { id: 'requests', label: `${t('proRequests.tabRequests')} (${available.length})` },
                  { id: 'offers', label: `${t('proRequests.tabOffers')} (${offers.length})` },
                  { id: 'files', label: `${t('proRequests.tabFiles')} (${files.length})` },
                ]}
              />
            </View>
          }
          ListEmptyComponent={
            <Empty {...emptyFor(seg)} />
          }
          ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
          renderItem={({ item }) => {
            if (seg === 'offers') {
              const o = item as Offer;
              const r = requests.find((x) => x.id === o.requestId);
              return <OfferRow o={o} r={r} onPress={() => nav.navigate('ProRequestDetail', { id: o.requestId })} />;
            }
            const r = item as TransitRequest;
            return (
              <RequestCard
                r={r}
                state={seg === 'requests' ? 'awaiting' : requestState(r, offers)}
                onPress={() => nav.navigate('ProRequestDetail', { id: r.id })}
              />
            );
          }}
        />
      )}
    </Screen>
  );
}
