import React, { useEffect, useRef, useState } from 'react';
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

const POLL_MS = 5000;
const MAX_ATTEMPTS = 60; // ~5 minutes

export function PaymentGatewayScreen({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'PaymentGateway'>) {
  const { t } = useLang();
  const { colors } = useTheme();
  const { confirmFeePayment } = useApp();
  const toast = useToast();
  const [status, setStatus] = useState<'waiting' | 'confirmed' | 'failed'>('waiting');
  const attempts = useRef(0);
  const stopped = useRef(false);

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
          if (x instanceof ApiError && (x.code === 'notFound' || x.code === 'forbidden')) {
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

  const cancel = () => {
    stopped.current = true;
    toast.show(t('payment.cancelled'));
    navigation.goBack();
  };

  return (
    <Screen>
      <Header title={t('payment.gatewayTitle')} onBack={cancel} />
      <Card style={{ alignItems: 'center', gap: 12 }}>
        <CreditCard size={30} color={colors.blue} />
        <Txt w="extra" size={20} color={colors.blue}>{route.params.amount} {t('app.currency')}</Txt>
        <Txt w="bold" size={14} align="center">
          {status === 'confirmed' ? t('payment.confirmed') : status === 'failed' ? t('payment.failed') : t('payment.pendingTitle')}
        </Txt>
        <Txt size={13} color={colors.textSec} align="center">
          {status === 'waiting' ? t('payment.pendingText') : status === 'failed' ? t('payment.failedText') : ''}
        </Txt>
        {route.params.redirectUrl ? (
          <Txt size={11.5} color={colors.textMuted} align="center">{route.params.redirectUrl}</Txt>
        ) : null}
      </Card>
      {status !== 'confirmed' ? (
        <Button label={t('payment.failureCancel')} variant="secondary" onPress={cancel} />
      ) : null}
    </Screen>
  );
}
