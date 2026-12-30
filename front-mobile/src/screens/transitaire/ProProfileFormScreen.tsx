import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { Screen, Header, Button, Input, Chip, Card, Row } from '../../components/ui';
import { DocField } from '../../components/DocField';
import { Txt } from '../../components/Txt';
import { VerificationBadge } from '../../components/domain';
import { useLang } from '../../hooks/useLang';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { useToast } from '../../store/Toast';
import { ApiError } from '../../api';
import { loadPlaces, OPERATIONS, usePlaces } from '../../data/places';
import { INCLUDED_SERVICES } from '../../data/options';
import type { DocMeta, Operation, ZoneId } from '../../types';

const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

/** Cahier §7.2.1 : inscription professionnelle — société, opérations, zones, patente, registre de commerce. */
export function ProProfileFormScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'ProProfileForm'>) {
  const { t } = useLang();
  const places = usePlaces();
  useEffect(() => { void loadPlaces(); }, []);
  const { colors } = useTheme();
  const { user, submitPro, logout } = useApp();
  const toast = useToast();
  const p = user?.pro;
  // At registration the backend stores the account holder's name as the company
  // placeholder. Treat that value as "not set" so the field shows the real
  // company the user enters instead of their personal name.
  const accountName = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
  const storedCompany = (p?.company ?? '').trim();
  const initialCompany = storedCompany && storedCompany !== accountName ? storedCompany : '';
  const [company, setCompany] = useState(initialCompany);
  const [ops, setOps] = useState<Operation[]>(p?.operations ?? []);
  const [zones, setZones] = useState<ZoneId[]>(p?.zones ?? []);
  const [services, setServices] = useState<string[]>(p?.services ?? []);
  const [patente, setPatente] = useState<DocMeta | null>(p?.patente ?? null);
  const [rc, setRc] = useState<DocMeta | null>(p?.registreCommerce ?? null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<Record<string, string>>({});
  const firstTime = !initialCompany;

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!company.trim()) e.company = t('errors.required');
    if (!ops.length) e.ops = t('errors.profileRequired');
    if (!zones.length) e.zones = t('errors.profileRequired');
    if (!services.length) e.services = t('errors.servicesRequired');
    if (!patente || !rc) e.docs = t('errors.docsRequired');
    setErr(e);
    if (Object.keys(e).length) return;
    setLoading(true);
    try {
      await submitPro({ company, operations: ops, zones, services, patente, registreCommerce: rc });
      toast.show(t('toast.verificationSent'), t('toast.verificationSentSub'));
      if (navigation.canGoBack()) navigation.goBack();
    } catch (x) {
      toast.show(t(`errors.${x instanceof ApiError ? x.code : 'generic'}`), undefined, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <Header
        title={t('pro.registerTitle')} subtitle={t('pro.registerSub')}
        onBack={navigation.canGoBack() ? () => navigation.goBack() : undefined}
      />
      <View style={{ gap: 16 }}>
        {p && (
          <Card style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Txt w="semibold" size={13} color={colors.textSec}>{t('profile.verificationStatus')}</Txt>
              <VerificationBadge status={p.status} />
            </View>
            {!!p.documents?.length && (
              <View style={{ gap: 6 }}>
                <Txt w="semibold" size={13} color={colors.textSec}>{t('pro.submittedDocs')}</Txt>
                {p.documents.map((d) => (
                  <Row key={d.id} label={d.name} value={t('doc.uploaded')} />
                ))}
                <Txt size={11.5} color={colors.textMuted}>{t('pro.docsClassificationNote')}</Txt>
              </View>
            )}
          </Card>
        )}
        <Input label={t('pro.company')} value={company} onChangeText={setCompany} error={err.company} placeholder={t('pro.companyExample')} hint={t('pro.companyHint')} />
        <View style={{ gap: 8 }}>
          <Txt w="semibold" size={13} color={colors.textSec}>{t('pro.operations')}</Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {OPERATIONS.map((o) => (
              <Chip key={o} label={t(o === 'import' ? 'pro.opImport' : 'pro.opExport')} active={ops.includes(o)} onPress={() => setOps(toggle(ops, o))} />
            ))}
          </View>
          {!!err.ops && <Txt size={12} color={colors.danger}>{err.ops}</Txt>}
        </View>
        <View style={{ gap: 8 }}>
          <Txt w="semibold" size={13} color={colors.textSec}>{t('pro.zones')}</Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {places.zones.map((z) => (
              <Chip key={z} label={places.zoneLabel(z)} active={zones.includes(z)} onPress={() => setZones(toggle(zones, z))} />
            ))}
          </View>
          {!!err.zones && <Txt size={12} color={colors.danger}>{err.zones}</Txt>}
        </View>
        <View style={{ gap: 8 }}>
          <Txt w="semibold" size={13} color={colors.textSec}>{t('pro.services')}</Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {INCLUDED_SERVICES.map((service) => (
              <Chip
                key={service}
                label={t(`services.${service}`)}
                active={services.includes(service)}
                onPress={() => setServices(toggle(services, service))}
              />
            ))}
          </View>
          {!!err.services && <Txt size={12} color={colors.danger}>{err.services}</Txt>}
        </View>
        <Card style={{ gap: 14 }}>
          <Txt w="extra" size={14}>{t('pro.docsTitle')}</Txt>
          <DocField label={t('pro.patente')} value={patente} onChange={setPatente} category="patente" context="provider" />
          <DocField label={t('pro.registreCommerce')} value={rc} onChange={setRc} category="commercial_register" context="provider" />
          {!!err.docs && <Txt size={12} color={colors.danger}>{err.docs}</Txt>}
        </Card>
        <Button label={firstTime ? t('pro.submit') : t('pro.resubmit')} onPress={submit} loading={loading} />
        
      </View>
    </Screen>
  );
}
