import React, { useState } from 'react';
import { View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Trash2 } from 'lucide-react-native';
import { Button, Card, Section, Sheet } from './ui';
import { Txt } from './Txt';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../hooks/useLang';
import { useApp } from '../store/AppContext';
import { useToast } from '../store/Toast';
import { apiClient } from '../api';
import { mapRequestError, type DeletionErrorKind } from '../utils/accountDeletion';
import type { RootStackParamList } from '../navigation/types';

const ERROR_KEY: Record<DeletionErrorKind, string> = {
  network: 'deleteAccount.errNetwork',
  unauthorized: 'deleteAccount.errUnauthorized',
  rate_limited: 'deleteAccount.errRateLimited',
  invalid_otp: 'deleteAccount.errInvalid',
  expired_otp: 'deleteAccount.errExpired',
  too_many_attempts: 'deleteAccount.errTooMany',
  generic: 'deleteAccount.errGeneric',
};

/**
 * "Delete account" danger-zone section. The confirmation sheet collects
 * intent, then requests a real account-deletion OTP via
 * /auth/account-deletion/request-otp BEFORE navigating — the OTP screen only
 * opens once the backend accepted the send and returned a challengeId.
 */
export function DeleteAccount() {
  const { t } = useLang();
  const { colors } = useTheme();
  const { user } = useApp();
  const toast = useToast();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [open, setOpen] = useState(false);
  const [requesting, setRequesting] = useState(false);

  const continueToVerification = async () => {
    if (requesting) return;
    setRequesting(true);
    try {
      // Backend confirms the OTP challenge was accepted before we navigate.
      const res = await apiClient.requestAccountDeletionOtp();
      setOpen(false);
      navigation.navigate('AccountDeletionVerify', {
        email: user?.email,
        challengeId: res.challengeId,
      });
    } catch (e) {
      const kind = mapRequestError(e);
      toast.show(t(ERROR_KEY[kind]), undefined, 'error');
    } finally {
      setRequesting(false);
    }
  };

  return (
    <>
      <Section title={t('deleteAccount.sectionTitle')}>
        <Card style={{ borderColor: colors.dangerSoft }}>
          <View style={{ gap: 12 }}>
            <Txt size={13} color={colors.textSec}>{t('deleteAccount.hint')}</Txt>
            <Button
              variant="danger"
              label={t('deleteAccount.title')}
              icon={<Trash2 size={17} color={colors.danger} />}
              onPress={() => setOpen(true)}
              accessibilityLabel={t('deleteAccount.title')}
            />
          </View>
        </Card>
      </Section>

      <Sheet visible={open} onClose={() => { if (!requesting) setOpen(false); }} title={t('deleteAccount.confirmTitle')}>
        <View style={{ gap: 14 }}>
          <Txt size={13.5} color={colors.textSec}>{t('deleteAccount.confirmBody')}</Txt>
          <Button label={t('common.continue')} onPress={() => void continueToVerification()} loading={requesting} />
          <Button variant="ghost" label={t('common.cancel')} onPress={() => setOpen(false)} disabled={requesting} />
        </View>
      </Sheet>
    </>
  );
}
