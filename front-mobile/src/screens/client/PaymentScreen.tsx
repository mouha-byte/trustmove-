import React, { useState } from 'react';
import { CreditCard } from 'lucide-react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { Screen, Header, Card, Button, Empty } from '../../components/ui';
import { Txt } from '../../components/Txt';
import { useLang } from '../../hooks/useLang';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { ApiError } from '../../api';
import { useToast } from '../../store/Toast';
import { FEE_STEP } from '../../data/options';
import { computeFee } from '../../utils/derive';

export function PaymentScreen({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'Payment'>) {
  const { t } = useLang();
  const { colors } = useTheme();
  const { requests, offers, settings, createFeePayment, confirmFeePayment } = useApp();
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const r = requests.find((x) => x.id === route.params.id);
  if (!r) {
    return (
      <Screen>
        <Header title={t('payment.title')} onBack={() => navigation.goBack()} />
        <Empty icon={<CreditCard size={30} color={colors.blue} />} title={t('errors.notFound')} />
      </Screen>
    );
  }
  const offer = offers.find((o) => o.id === r.selectedOfferId);
  const amount = r.feeAmount ?? computeFee(settings.fee, offer?.price ?? 0);

  const beginPayment = async () => {
    setLoading(true);
    try {
      const payment = await createFeePayment(r.id);
      if (payment.paid) {
        await confirmFeePayment(payment.paymentId);
        toast.show(t('toast.paymentDone'), t('toast.paymentDoneSub', { step: FEE_STEP }));
        navigation.goBack();
        return;
      }
      if (!payment.redirectUrl) {
        toast.show(t('payment.unavailable'), undefined, 'error');
        return;
      }
      navigation.navigate('PaymentGateway', {
        paymentId: payment.paymentId, amount: payment.amount, redirectUrl: payment.redirectUrl,
      });
    } catch (x) {
      toast.show(t(`errors.${x instanceof ApiError ? x.code : 'generic'}`), undefined, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <Header title={t('payment.title')} subtitle={t('payment.subtitle', { ref: r.ref, step: FEE_STEP })} onBack={() => navigation.goBack()} />
      <Card style={{ alignItems: 'center', gap: 8, marginBottom: 16 }}>
        <Txt size={13} color={colors.textSec}>{t('payment.amount')}</Txt>
        <Txt w="extra" size={32} color={colors.blue}>{amount} {t('app.currency')}</Txt>
      </Card>
      <Txt size={13} color={colors.textSec} style={{ marginBottom: 16 }}>{t('payment.gatewayIntro')}</Txt>
      <Button label={loading ? t('payment.processing') : t('payment.payOnline')} icon={<CreditCard size={18} color="#FFFFFF" />} onPress={beginPayment} loading={loading} />
    </Screen>
  );
}
