import React from 'react';
import { View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ShieldAlert, ShieldCheck, Hourglass } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../hooks/useLang';
import { useApp } from '../store/AppContext';
import { FEATURES } from '../config/features';
import { Button, Card } from './ui';
import { Txt } from './Txt';
import { VerificationBadge } from './domain';
import type { RootStackParamList } from '../navigation/types';

/** Cahier §7.2.2 : écran affiché tant que le compte professionnel n'est pas approuvé. */
export function VerificationGate() {
  const { t } = useLang();
  const { colors } = useTheme();
  const { user, devApprove } = useApp();
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const pro = user?.pro;
  if (!pro) {
    return (
      <Card style={{ alignItems: 'center', gap: 10, marginTop: 8 }}>
        <ShieldAlert size={36} color={colors.warn} />
        <Txt w="extra" size={17} align="center">{t('verification.profileMissing')}</Txt>
        <Txt size={13} color={colors.textSec} align="center">{t('verification.profileMissingText')}</Txt>
        <Button label={t('pro.completeDocuments')} onPress={() => nav.navigate('ProProfileForm')} />
      </Card>
    );
  }
  const s = pro.status;
  const Icon = s === 'pending' ? Hourglass : s === 'approved' ? ShieldCheck : ShieldAlert;
  const color = s === 'pending' || s === 'incomplete' ? colors.warn : s === 'approved' ? colors.ok : colors.danger;
  const canEdit = s === 'incomplete' || s === 'rejected';
  return (
    <Card style={{ alignItems: 'center', gap: 10, marginTop: 8 }}>
      <Icon size={36} color={color} />
      <Txt w="extra" size={17} align="center">{t(`verification.${s}`)}</Txt>
      <VerificationBadge status={s} />
      <Txt size={13} color={colors.textSec} align="center">{t(`verification.${s}Text`)}</Txt>
      {!!(pro.reasonKey || pro.reason) && <Txt w="semibold" size={13} color={colors.danger} align="center">{t('verification.reason', { reason: pro.reasonKey ? t(pro.reasonKey) : pro.reason })}</Txt>}
      <Txt size={12} color={colors.textMuted} align="center">{t('verification.blocked')}</Txt>
      <View style={{ alignSelf: 'stretch', gap: 8, marginTop: 6 }}>
        {s === 'pending' && (
          <Button label={t('profile.manageDocuments')} onPress={() => nav.navigate('ProProfileForm')} />
        )}
        {canEdit && <Button label={s === 'incomplete' ? t('pro.completeDocuments') : t('pro.resubmit')} onPress={() => nav.navigate('ProProfileForm')} />}
        {FEATURES.devTools && s !== 'approved' && (
          <>
            <Txt w="bold" size={11.5} color={colors.textMuted} align="center">{t('dev.title')}</Txt>
            <Button small variant="secondary" label={t('dev.approve')} onPress={() => devApprove('approved')} />
            <Button small variant="danger" label={t('dev.reject')} onPress={() => devApprove('rejected')} />
            <Button small variant="secondary" label={t('dev.incomplete')} onPress={() => devApprove('incomplete')} />
          </>
        )}
      </View>
    </Card>
  );
}
