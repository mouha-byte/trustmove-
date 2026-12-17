import React, { useEffect } from 'react';
import { FlatList, Pressable, RefreshControl, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Bell } from 'lucide-react-native';
import type { RootStackParamList } from '../../navigation/types';
import { Screen, Header, Card, Empty, Button, useScreenBottomPadding } from '../../components/ui';
import { Txt } from '../../components/Txt';
import { useLang } from '../../hooks/useLang';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { formatDate } from '../../utils/derive';
import type { AppNotification } from '../../types';

export function NotificationsScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'Notifications'>) {
  const { t, lang } = useLang();
  const { colors } = useTheme();
  const { notifications, unread, markNotificationsRead, user, refreshData, dataLoading } = useApp();
  const bottomPad = useScreenBottomPadding();

  useEffect(() => {
    return () => {
      markNotificationsRead().catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openNotification = (n: AppNotification) => {
    const rid = n.params?.request_id;
    if (rid == null || rid === '') return;
    const id = String(rid);
    if (user != null && user.role !== 'client') navigation.navigate('ProRequestDetail', { id });
    else navigation.navigate('RequestDetail', { id });
    markNotificationsRead().catch(() => {});
  };

  return (
    <Screen scroll={false}>
      <FlatList
        style={{ flex: 1 }}
        data={notifications}
        keyExtractor={(n: AppNotification) => n.id}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingTop: 8, paddingBottom: bottomPad }}
        refreshControl={
          <RefreshControl
            refreshing={dataLoading}
            onRefresh={() => { if (!dataLoading) refreshData().catch(() => undefined); }}
            tintColor={colors.blue}
            colors={[colors.blue]}
            progressBackgroundColor={colors.surfaceElevated}
          />
        }
        ListHeaderComponent={
          <>
            <Header title={t('notif.title')} onBack={() => navigation.goBack()} />
            {unread > 0 && (
              <Button small variant="secondary" label={t('notif.markRead')} onPress={markNotificationsRead} style={{ marginBottom: 12, alignSelf: 'flex-start' }} />
            )}
          </>
        }
        ListEmptyComponent={<Empty icon={<Bell size={30} color={colors.blue} />} title={t('notif.empty')} />}
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
        renderItem={({ item: n }) => {
          const canOpen = n.params?.request_id != null && n.params?.request_id !== '';
          return (
            <Pressable onPress={() => openNotification(n)} disabled={!canOpen} style={{ opacity: canOpen ? 1 : 0.9 }}>
              <Card accent={n.read ? undefined : colors.blue} style={{ gap: 4 }}>
                <Txt w="bold" size={14}>{t(n.titleKey, n.params ?? {})}</Txt>
                <Txt size={13} color={colors.textSec}>{t(n.bodyKey, n.params ?? {})}</Txt>
                <Txt size={11} color={colors.textMuted}>{formatDate(n.createdAt, lang)}</Txt>
              </Card>
            </Pressable>
          );
        }}
      />
    </Screen>
  );
}
