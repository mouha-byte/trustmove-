import React, { useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, View } from 'react-native';
import { FileText, Plus } from 'lucide-react-native';
import type { RootStackParamList, TabParamList } from '../../navigation/types';
import { Screen, Header, Chip, Empty, Button, Loading, useScreenBottomPadding } from '../../components/ui';
import { Txt } from '../../components/Txt';
import { RequestCard, WhatsAppFab } from '../../components/domain';
import { NotifBell } from '../../components/NotifBell';
import { useLang } from '../../hooks/useLang';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { requestState } from '../../utils/derive';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RequestState, TransitRequest } from '../../types';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';

export function ClientRequestsScreen(_: BottomTabScreenProps<TabParamList, 'ClientRequests'>) {
  const { t } = useLang();
  const { colors } = useTheme();
  const { requests, offers, dataLoading, refreshData } = useApp();
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [filter, setFilter] = useState<'all' | RequestState>('all');
  const bottomPad = useScreenBottomPadding(true, 72);
  const filters: { id: 'all' | RequestState; label: string }[] = [
    { id: 'all', label: t('requests.filterAll') },
    { id: 'awaiting', label: t('requests.stateAwaiting') },
    { id: 'hasOffers', label: t('requests.stateHasOffers') },
    { id: 'inProgress', label: t('requests.stateInProgress') },
    { id: 'completed', label: t('requests.stateCompleted') },
  ];
  const list = requests.filter((r) => filter === 'all' || requestState(r, offers) === filter);
  const offerCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of offers) m.set(o.requestId, (m.get(o.requestId) ?? 0) + 1);
    return m;
  }, [offers]);
  return (
    <Screen scroll={false} tabBar floatingAction={<WhatsAppFab />}>
      <FlatList
        style={{ flex: 1 }}
        data={list}
        keyExtractor={(r: TransitRequest) => r.id}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingTop: 8, paddingBottom: bottomPad }}
        refreshControl={
          <RefreshControl
            refreshing={dataLoading && requests.length > 0}
            onRefresh={() => { if (!dataLoading) refreshData().catch(() => undefined); }}
            tintColor={colors.blue}
            colors={[colors.blue]}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: 12, marginBottom: 12 }}>
            <Header title={t('requests.title')} subtitle={t('requests.subtitle')} right={<NotifBell />} />
            {list.length > 0 && (
              <Pressable style={{ flexDirection: 'row', gap: 8 }} onPress={() => nav.navigate('NewRequest')}>
                <Plus size={20} color={colors.blue} />
                <Txt w="bold" size={14} color={colors.blue}>{t('requests.create')}</Txt>
              </Pressable>
            )}
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {filters.map((f) => (
                <Chip key={f.id} label={f.label} active={filter === f.id} onPress={() => setFilter(f.id)} />
              ))}
            </View>
          </View>
        }
        ListEmptyComponent={dataLoading && requests.length === 0 ? (
          // Still loading: never claim "no requests" before the list arrived.
          <Loading label={t('common.loading')} />
        ) : (
          <View style={{ alignItems: 'center', paddingVertical: 48 }}>
            <FileText size={48} color={colors.blue} style={{ marginBottom: 16 }} />
            <Txt w="bold" size={16} align="center">{t('requests.empty')}</Txt>
            <Txt size={13} color={colors.textSec} align="center" style={{ marginTop: 8 }}>{t('requests.emptyText')}</Txt>
            <Button label={t('requests.create')} icon={<Plus size={18} color="#FFFFFF" />} onPress={() => nav.navigate('NewRequest')} style={{ marginTop: 16, width: '100%' }} />
          </View>
        )}
        ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
        renderItem={({ item: r }) => (
          <RequestCard
            r={r} state={requestState(r, offers)}
            offersCount={offerCounts.get(r.id) ?? 0}
            onPress={() => nav.navigate('RequestDetail', { id: r.id })}
          />
        )}
      />
    </Screen>
  );
}
