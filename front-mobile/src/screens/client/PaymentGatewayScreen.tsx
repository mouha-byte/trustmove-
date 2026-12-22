import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as WebBrowser from 'expo-web-browser';
import { View } from 'react-native';
import { CreditCard } from 'lucide-react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { Screen, Header, Card, Button } from '../../components/ui';
import { Txt } from '../../components/Txt';
import { useLang } from '../../hooks/useLang';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { useToast } from '../../store/Toast';
import { ApiError } from '../../api';
import { FEE_STEP } from '../../data/options';

/** Deep link opened by the backend's return page: closes the browser tab. */
const RETURN_URL = 'trustmove://payment';
const POLL_MS = 5000;
const MAX_ATTEMPTS = 200; // ~16 min: a ClicToPay session lasts 15 min

export function PaymentGatewayScreen({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'PaymentGateway'>) {
  const { t } = useLang();
  const { colors } = useTheme();
  const { confirmFeePayment } = useApp();
  const toast = useToast();
  const [status, setStatus] = useState<'waiting' | 'confirmed' | 'failed'>('waiting');
  const attempts = useRef(0);
  const stopped = useRef(false);

  const openPage = useCallback(() => {
    WebBrowser.openAuthSessionAsync(route.params.redirectUrl, RETURN_URL).catch(() => undefined);
  }, [route.params.redirectUrl]);

  // Straight to the bank page. The polling below shows the result when the
  // client comes back, however they come back.
  useEffect(() => { openPage(); }, [openPage]);

  useEffect(() => {
    stopped.current = false;
    const poll = async () => {
      while (!stopped.current && attempts.current < MAX_ATTEMPTS) {
        attempts.current += 1;
        try {
          await confirmFeePayment(route.params.paymentId);
          if (stopped.current) return;
          setStatus('confirmed');
          toast.show(t('toast.paymentDone'), t('toast.paymentDoneSub', { step: FEE_STEP }));
          navigation.pop(2);
          return;
        } catch (x) {
          if (x instanceof ApiError && x.code === 'paymentPending') {
            await new Promise((r) => setTimeout(r, POLL_MS));
            continue;
          }
          if (x instanceof ApiError && (x.code === 'paymentFailed' || x.code === 'notFound' || x.code === 'forbidden')) {
            setStatus('failed');
            return;
          }
          // transient network error: keep polling
          await new Promise((r) => setTimeout(r, POLL_MS));
        }
      }
      if (!stopped.current) setStatus('failed');
    };
    void poll();
    return () => { stopped.current = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.params.paymentId]);

  const leave = () => {
    stopped.current = true;
    navigation.goBack();
  };

  return (
    <Screen>
      <Header title={t('payment.gatewayTitle')} onBack={leave} />
      <Card style={{ alignItems: 'center', gap: 12 }}>
        <CreditCard size={30} color={colors.blue} />
        <Txt w="extra" size={20} color={colors.blue}>{route.params.amount} {t('app.currency')}</Txt>
        <Txt w="bold" size={14} align="center">
          {status === 'confirmed' ? t('payment.confirmed') : status === 'failed' ? t('payment.failed') : t('payment.pendingTitle')}
        </Txt>
        <Txt size={13} color={colors.textSec} align="center">
          {status === 'waiting' ? t('payment.pendingText') : status === 'failed' ? t('payment.failedText') : ''}
        </Txt>
      </Card>
      {status === 'waiting' ? (
        <View style={{ gap: 10, marginTop: 16 }}>
          <Button label={t('payment.openPage')} onPress={openPage} />
          <Button label={t('payment.back')} variant="secondary" onPress={leave} />
        </View>
      ) : status === 'failed' ? (
        <View style={{ marginTop: 16 }}>
          <Button label={t('payment.retry')} onPress={leave} />
        </View>
      ) : null}
    </Screen>
  );
}
