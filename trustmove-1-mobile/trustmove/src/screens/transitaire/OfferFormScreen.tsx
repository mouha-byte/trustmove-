import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Plus, Trash2 } from 'lucide-react-native';
import type { RootStackParamList } from '../../navigation/types';
import { Screen, Header, Button, Input, Chip, Card, Row } from '../../components/ui';
import { Txt } from '../../components/Txt';
import { DocField } from '../../components/DocField';
import { useLang } from '../../hooks/useLang';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { useToast } from '../../store/Toast';
import { ApiError } from '../../api';
import { EXCLUDED_SERVICES, INCLUDED_SERVICES } from '../../data/options';
import { toNumber } from '../../utils/validate';
import type { DocMeta, FeeLine } from '../../types';

const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

/** Cahier §7.2.4 : prix total, détail des frais, durée, services inclus/exclus, remarques, contact. Validité 24 h fixée par le système. */
export function OfferFormScreen({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'OfferForm'>) {
  const { t } = useLang();
  const { colors } = useTheme();
  const { user, available, createOffer } = useApp();
  const toast = useToast();
  const r = available.find((x) => x.id === route.params.id);
  const [price, setPrice] = useState('');
  const [days, setDays] = useState('');
  const [fees, setFees] = useState<{ label: string; amount: string }[]>([]);
  const [included, setIncluded] = useState<string[]>(['customsFormalities', 'customsDeclaration']);
  const [excluded, setExcluded] = useState<string[]>(['dutiesAndTaxes']);
  const [notes, setNotes] = useState('');
  const [extraDoc, setExtraDoc] = useState<DocMeta | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<Record<string, string>>({});

  const submit = async () => {
    const e: Record<string, string> = {};
    const p = toNumber(price);
    const d = toNumber(days);
    if (!(p > 0)) e.price = t('errors.invalidAmount');
    if (!(d > 0)) e.days = t('errors.invalidDays');
    if (!included.length) e.included = t('errors.offerServicesRequired');
    setErr(e);
    if (Object.keys(e).length) return;
    if (!r) {
      toast.show(t('errors.notFound'), undefined, 'error');
      return;
    }
    const feeLines: FeeLine[] = fees
      .filter((f) => f.label.trim() && toNumber(f.amount) > 0)
      .map((f) => ({ label: f.label.trim(), amount: toNumber(f.amount) }));
    setLoading(true);
    try {
      await createOffer(r.id, { price: p, fees: feeLines, days: d, included, excluded, notes: notes.trim(), phone: user?.phone ?? '', email: user?.email ?? '', extraDoc });
      toast.show(t('toast.offerSent'), t('toast.offerSentSub'));
      navigation.goBack();
    } catch (x) {
      toast.show(t(`errors.${x instanceof ApiError ? x.code : 'generic'}`), undefined, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <Header title={t('offerForm.title')} subtitle={r?.ref} onBack={() => navigation.goBack()} />
      <View style={{ gap: 16 }}>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1.3 }}>
            <Input label={t('offerForm.price')} value={price} onChangeText={setPrice} keyboardType="decimal-pad" error={err.price} />
          </View>
          <View style={{ flex: 1 }}>
            <Input label={t('offerForm.days')} value={days} onChangeText={setDays} keyboardType="number-pad" error={err.days} />
          </View>
        </View>

        <Card style={{ gap: 10 }}>
          <Txt w="extra" size={14}>{t('offerForm.fees')}</Txt>
          {fees.map((f, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
              <View style={{ flex: 1.5 }}>
                <Input placeholder={t('offerForm.feeLabel')} value={f.label} onChangeText={(v) => setFees(fees.map((x, j) => (j === i ? { ...x, label: v } : x)))} />
              </View>
              <View style={{ flex: 1 }}>
                <Input placeholder={t('offerForm.feeAmount')} value={f.amount} keyboardType="decimal-pad" onChangeText={(v) => setFees(fees.map((x, j) => (j === i ? { ...x, amount: v } : x)))} />
              </View>
              <Pressable onPress={() => setFees(fees.filter((_, j) => j !== i))} hitSlop={8} style={{ height: 50, justifyContent: 'center' }}>
                <Trash2 size={20} color={colors.danger} />
              </Pressable>
            </View>
          ))}
          <Button small variant="secondary" label={t('offerForm.addFee')} icon={<Plus size={16} color={colors.blue} />} onPress={() => setFees([...fees, { label: '', amount: '' }])} />
        </Card>

        <View style={{ gap: 8 }}>
          <Txt w="semibold" size={13} color={colors.ok}>{t('offerForm.included')}</Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {INCLUDED_SERVICES.map((k) => (
              <Chip key={k} label={t(`services.${k}`)} active={included.includes(k)} onPress={() => setIncluded(toggle(included, k))} />
            ))}
          </View>
          {!!err.included && <Txt size={12} color={colors.danger}>{err.included}</Txt>}
        </View>
        <View style={{ gap: 8 }}>
          <Txt w="semibold" size={13} color={colors.danger}>{t('offerForm.excluded')}</Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {EXCLUDED_SERVICES.map((k) => (
              <Chip key={k} label={t(`services.${k}`)} active={excluded.includes(k)} onPress={() => setExcluded(toggle(excluded, k))} />
            ))}
          </View>
        </View>

        <Input label={t('offerForm.notes')} value={notes} onChangeText={setNotes} multiline placeholder={t('offerForm.notesPlaceholder')} />
        <DocField label={t('offer.extraDocument')} value={extraDoc} onChange={setExtraDoc} />
        <Card style={{ gap: 6 }}>
          <Txt w="semibold" size={13} color={colors.textSec}>{t('offerForm.contactReadonly')}</Txt>
          <Row label={t('auth.phone')} value={user?.phone || '—'} />
          <Row label={t('auth.email')} value={user?.email || '—'} />
        </Card>
        <Txt size={12} color={colors.textMuted}>{t('offerForm.validity')}</Txt>
        <Button label={t('offerForm.send')} onPress={submit} loading={loading} />
      </View>
    </Screen>
  );
}
