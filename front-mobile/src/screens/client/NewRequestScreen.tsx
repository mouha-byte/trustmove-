import React, { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { Screen, Header, Button, Input, Segmented } from '../../components/ui';
import { Select } from '../../components/Select';
import { Txt } from '../../components/Txt';
import { DocField } from '../../components/DocField';
import { WhatsAppFab } from '../../components/domain';
import { useLang } from '../../hooks/useLang';
import { useApp } from '../../store/AppContext';
import { useToast } from '../../store/Toast';
import { ApiError } from '../../api';
import { prefetchLocations, uploadDocument } from '../../api/realApi';
import { DESTINATION_PLACES, ORIGIN_PLACES } from '../../data/places';
import { CURRENCIES, UNITS } from '../../data/options';
import { toNumber } from '../../utils/validate';
import type { Currency, DocMeta, Unit } from '../../types';

type Origin = 'china' | 'tunisia';

export function NewRequestScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'NewRequest'>) {
  const { t } = useLang();
  const { createRequest, refreshData } = useApp();
  const toast = useToast();
  const [origin, setOrigin] = useState<Origin>('china');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [desc, setDesc] = useState('');
  const [qty, setQty] = useState('');
  const [unit, setUnit] = useState<Unit>('units');
  const [value, setValue] = useState('');
  const [currency, setCurrency] = useState<Currency>('USD');
  const [doc, setDoc] = useState<DocMeta | null>(null);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [invoiceDate, setInvoiceDate] = useState('');
  const [loading, setLoading] = useState(false);
  const [showInvoice, setShowInvoice] = useState(false);
  const [showCalendar, setShowCalendar] = useState(false);
  const req = (k: string) => `${t(k)} *`;
  const [err, setErr] = useState<Record<string, string>>({});

  // Load the locations list while the user fills the form, so submitting
  // does not wait for it.
  useEffect(() => { prefetchLocations(); }, []);

  const changeOrigin = (o: Origin) => {
    setOrigin(o); setFrom(''); setTo('');
  };

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!from) e.from = t('errors.required');
    if (!to) e.to = t('errors.required');
    if (!desc.trim()) e.desc = t('newRequest.errDescription');
    const q = toNumber(qty);
    const v = toNumber(value);
    if (!(q > 0)) e.qty = t('newRequest.errQuantity');
    if (!(v > 0)) e.value = t('newRequest.errValue');
    setErr(e);
    if (Object.keys(e).length) return;
    setLoading(true);
    try {
      const r = await createRequest({
        originCountry: origin, originPlace: from, destination: to, description: desc.trim(),
        quantity: q, unit, value: v, currency, doc, invoiceNumber, supplierName, invoiceDate,
      });
      toast.show(t('toast.requestCreated', { ref: r.ref }), t('toast.requestCreatedSub'));
      navigation.replace('RequestDetail', { id: r.id });
      // The document is uploaded only now that the request exists
      // (request_documents.request_id is NOT NULL). It runs after the request
      // is shown, so the user does not wait for the file transfer.
      if (doc?.localFile) {
        uploadDocument(doc.localFile, 'commercial_invoice', {
          context: 'request',
          requestType: 'TRANSIT',
          requestId: r.id,
        })
          .then(() => refreshData().catch(() => undefined))
          .catch(() => toast.show(t('doc.uploadError'), undefined, 'error'));
      }
    } catch (x) {
      toast.show(t(`errors.${x instanceof ApiError ? x.code : 'generic'}`), undefined, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen floatingAction={<WhatsAppFab topicKey="whatsapp.topicRequestHelp" />}>
      <Header title={t('newRequest.title')} subtitle={t('newRequest.subtitle')} onBack={() => navigation.goBack()} />
      <View style={{ gap: 14 }}>
        <View style={{ gap: 6 }}>
          <Segmented<Origin>
            value={origin}
            options={[{ id: 'china', label: t('newRequest.china') }, { id: 'tunisia', label: t('newRequest.tunisia') }]}
            onChange={changeOrigin}
          />
          <Txt size={12.5}>{t(origin === 'china' ? 'newRequest.routeImport' : 'newRequest.routeExport')}</Txt>
        </View>
        <Select
          label={req('newRequest.originPlace')} value={from} onChange={setFrom} error={err.from}
          options={ORIGIN_PLACES[origin].map((p) => ({ id: p.id, label: t(`places.${p.id}`) }))}
        />
        <Select
          label={req('newRequest.destination')} value={to} onChange={setTo} error={err.to}
          options={DESTINATION_PLACES[origin].map((p) => ({ id: p.id, label: t(`places.${p.id}`) }))}
        />
        <Input
          label={req('newRequest.description')} value={desc} onChangeText={setDesc} multiline
          placeholder={t('newRequest.descriptionPlaceholder')} error={err.desc}
        />
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Input label={req('newRequest.quantity')} value={qty} onChangeText={setQty} keyboardType="decimal-pad" error={err.qty} />
          </View>
          <View style={{ flex: 1 }}>
            <Select label={t('newRequest.unit')} value={unit} onChange={(u) => setUnit(u as Unit)} options={UNITS.map((u) => ({ id: u, label: t(`units.${u}`) }))} />
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1.4 }}>
            <Input label={req('newRequest.value')} value={value} onChangeText={setValue} keyboardType="decimal-pad" error={err.value} />
          </View>
          <View style={{ flex: 1 }}>
            <Select label={t('newRequest.currency')} value={currency} onChange={(c) => setCurrency(c as Currency)} options={CURRENCIES.map((c) => ({ id: c, label: c }))} />
          </View>
        </View>
        <DocField label={t('newRequest.docLabel')} value={doc} onChange={setDoc} deferUpload />
        <Button
          small variant="ghost"
          label={`${showInvoice ? '−' : '+'} ${t('newRequest.invoiceDetails')}`}
          onPress={() => setShowInvoice((v) => !v)}
        />
        {showInvoice && (
          <>
            <Input label={t('newRequest.invoiceNumber')} value={invoiceNumber} onChangeText={setInvoiceNumber} />
            <Input label={t('newRequest.supplierName')} value={supplierName} onChangeText={setSupplierName} />
            <Pressable onPress={() => setShowCalendar(true)}>
              <View pointerEvents="none">
                <Input label={t('newRequest.invoiceDate')} value={invoiceDate} editable={false} placeholder="AAAA-MM-JJ" />
              </View>
            </Pressable>
            {showCalendar && (
              <DateTimePicker
                mode="date" maximumDate={new Date()}
                value={invoiceDate ? new Date(invoiceDate) : new Date()}
                onChange={(ev, d) => {
                  setShowCalendar(false);
                  // Local date: toISOString() would shift it by the timezone.
                  if (ev.type === 'set' && d) setInvoiceDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
                }}
              />
            )}
          </>
        )}
        <Button label={t('newRequest.publish')} onPress={submit} loading={loading} />
      </View>
    </Screen>
  );
}
