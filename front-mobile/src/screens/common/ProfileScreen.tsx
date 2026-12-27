import React, { useState } from 'react';
import { Alert, Image, View, Pressable } from 'react-native';
import { LogOut, Pencil, RotateCcw, User as UserIcon, MessageCircle, KeyRound } from 'lucide-react-native';
import { Screen, Header, Card, Row, Button, Section, Badge } from '../../components/ui';
import { Txt } from '../../components/Txt';
import { Prefs } from '../../components/Prefs';
import { VerificationBadge, WhatsAppButton } from '../../components/domain';
import { useLang } from '../../hooks/useLang';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { useToast } from '../../store/Toast';
import { FEATURES } from '../../config/features';
import { useNavigation } from '@react-navigation/native';
import Constants from 'expo-constants';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { Logo } from '../../components/Logo';
import { resolveClientName } from '../../utils/user';
import { DeleteAccount } from '../../components/DeleteAccount';

function ProfileAvatar({ uri, name, size = 88 }: { uri?: string | null; name: string; size?: number }) {
  const { colors } = useTheme();
  const [imgFailed, setImgFailed] = useState(false);
  React.useEffect(() => setImgFailed(false), [uri]);
  const showImage = !!uri && !imgFailed;
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      {showImage ? (
        <Image source={{ uri: uri! }} style={{ width: '100%', height: '100%' }} resizeMode="cover" onError={() => setImgFailed(true)} />
      ) : initials ? (
        <Txt w="extra" size={Math.round(size * 0.36)} color="#FFFFFF">{initials}</Txt>
      ) : (
        <UserIcon size={Math.round(size * 0.42)} color="#FFFFFF" />
      )}
    </View>
  );
}

export function ProfileScreen() {
  const { t } = useLang();
  const { colors } = useTheme();
  const { user, logout, devReset, devApprove } = useApp();
  const toast = useToast();
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [showAccount, setShowAccount] = useState(false);
  if (!user) return null;
  const confirmLogout = () => Alert.alert(t('profile.logout'), t('profile.logoutConfirm'), [
    { text: t('common.cancel'), style: 'cancel' },
    { text: t('profile.logout'), style: 'destructive', onPress: () => { void logout(); } },
  ]);
  const isPro = user.role !== 'client';
  const isClient = !isPro;
  // Display name: providers keep their business identity (user.name = company);
  // clients resolve fullName → firstName+lastName, never the email.
  const fullName = isPro
    ? (user.name && user.name !== user.email ? user.name.trim() : '')
    : resolveClientName(user);
  const hasName = fullName.length > 0;
  return (
    <Screen tabBar>
      <Header title={t('profile.title')} subtitle={t('profile.subtitle')} />
      <View style={{ alignItems: 'center', gap: 6, paddingVertical: 8 }}>
        <ProfileAvatar uri={user.avatarUrl} name={hasName ? fullName : ''} />
        {hasName ? (
          <Txt w="extra" size={20} align="center">{fullName}</Txt>
        ) : (
          <Txt w="semibold" size={16} color={colors.textSec} align="center">{t('profile.completeProfile')}</Txt>
        )}
        
        {isPro && user.pro && <VerificationBadge status={user.pro.status} />}
        {isClient && (
          <Button
            small
            variant="secondary"
            label={t('profile.editProfile')}
            icon={<Pencil size={15} color={colors.blue} />}
            onPress={() => nav.navigate('EditProfile')}
            style={{ marginTop: 8 }}
          />
        )}
      </View>
      <Section title={t('profile.infoTitle')}>
        <Card>
          {isClient && user.firstName && <Row label={t('profile.firstName')} value={user.firstName} />}
          {isClient && user.lastName && <Row label={t('profile.lastName')} value={user.lastName} />}
          <Row label={t('auth.phone')} value={user.phone} />
          <Row label={t('auth.email')} value={user.email} />
          {isPro && user.pro && <Row label={t('pro.company')} value={user.pro.company || '—'} />}
          {isPro && user.pro && !!(user.pro.reasonKey || user.pro.reason) && <Txt size={12.5} color={colors.danger}>{t('verification.reason', { reason: user.pro.reasonKey ? t(user.pro.reasonKey) : user.pro.reason })}</Txt>}
        </Card>
      </Section>
      {isPro && user.pro && (
        <Section title={t('profile.documentsTitle')}>
          <Card style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Txt w="semibold" size={13} color={colors.textSec}>{t('profile.verificationStatus')}</Txt>
              <VerificationBadge status={user.pro.status} />
            </View>
            <Txt size={12.5} color={colors.textSec}>{t('profile.documentsCount', { count: user.pro.documents?.length ?? 0 })}</Txt>
            <Button
              variant="secondary"
              label={t('profile.manageDocuments')}
              onPress={() => nav.navigate('ProProfileForm')}
            />
          </Card>
        </Section>
      )}
      <Section title={t('profile.sessionTitle')}>
        <Card style={{ gap: 10 }}>
          <Button
            variant="secondary"
            label={t('auth.changePassword')}
            icon={<KeyRound size={18} color={colors.blue} />}
            onPress={() => nav.navigate('ChangePassword')}
          />
          <Button variant="danger" label={t('profile.logout')} icon={<LogOut size={18} color={colors.danger} />} onPress={confirmLogout} />
        </Card>
      </Section>
      <View style={{ marginTop: 18 }}>
        <Prefs />
      </View>
      <View style={{ marginTop: 18 }}>
        <Pressable style={{ padding: 14, backgroundColor: 'rgba(37, 211, 102, 0.07)', borderRadius: 16, borderWidth: 1, borderColor: 'rgba(37, 211, 102, 0.3)' }} onPress={() => nav.navigate('Support')}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: '#25D366', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 12px rgba(37, 211, 102, 0.35)' }}>
              <MessageCircle size={20} color="#FFFFFF" />
            </View>
            <View style={{ flex: 1 }}>
              <Txt w="extra" size={13.5} color={colors.text}>{t('home.helpTitle')}</Txt>
              <Txt size={12} color={colors.textSec} style={{ marginTop: 2 }}>{t('home.helpText')}</Txt>
            </View>
            <Txt w="bold" size={12} color="#25D366">→</Txt>
          </View>
        </Pressable>
      </View>
      {FEATURES.devTools && (
        <View style={{ marginTop: 18, gap: 8 }}>
          <Txt w="bold" size={11.5} color={colors.textMuted}>{t('dev.title')}</Txt>
          {isPro && <Button small variant="danger" label={t('dev.suspend')} onPress={() => devApprove('suspended')} />}
          {isPro && <Button small variant="secondary" label={t('dev.incomplete')} onPress={() => devApprove('incomplete')} />}
          <Button
            small variant="ghost" label={t('dev.resetData')} icon={<RotateCcw size={16} color={colors.textSec} />}
            onPress={async () => { await devReset(); toast.show(t('toast.demoReset')); }}
          />
        </View>
      )}
      <View style={{ marginTop: 18, gap: 10 }}>
        <Button small variant="ghost" label={`${showAccount ? '−' : '+'} ${t('profile.accountSettings')}`} onPress={() => setShowAccount((v) => !v)} />
        {showAccount && <DeleteAccount />}
      </View>
      <Txt size={11.5} color={colors.textMuted} align="center" style={{ marginTop: 16 }}>{t('profile.version', { version: Constants.expoConfig?.version ?? '1.4' })}</Txt>
    </Screen>
  );
}
