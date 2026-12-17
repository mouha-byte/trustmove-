import React, { useRef, useState } from 'react';
import { Image, Platform, Pressable, TextInput, View } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { CalendarDays } from 'lucide-react-native';
import type { RootStackParamList } from '../../navigation/types';
import { Screen, Header, Button, Input } from '../../components/ui';
import { Txt } from '../../components/Txt';
import { useLang } from '../../hooks/useLang';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { useToast } from '../../store/Toast';
import { ApiError } from '../../api';
import { resolveClientName } from '../../utils/user';
import { radius } from '../../theme/tokens';

type TextInputInstance = React.ComponentRef<typeof TextInput>;

const toIsoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const parseDay = (v?: string | null): string | null => {
  if (!v) return null;
  const m = String(v).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
};

/**
 * Edit My Profile — backed by PATCH /users/me (UpdateProfileDto allowlist:
 * firstName, lastName, fullName, preferredLanguage, dateOfBirth).
 *
 * Email/phone are not editable here: PATCH /users/me rejects changes
 * (400 — verification workflow required). avatar_url has no upload
 * endpoint. dateOfBirth accepts 'YYYY-MM-DD' and must not be a future
 * date; the backend cannot clear it to NULL, so no clear action is shown.
 */
export function EditProfileScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'EditProfile'>) {
  const { t, lang } = useLang();
  const { colors } = useTheme();
  const { user, updateProfile } = useApp();
  const toast = useToast();

  const resolved = user ? resolveClientName(user) : '';
  const resolvedParts = resolved ? resolved.split(/\s+/).filter(Boolean) : [];
  const initialDob = parseDay(user?.dateOfBirth);
  const [firstName, setFirstName] = useState((user?.firstName || resolvedParts[0] || '').trim());
  const [lastName, setLastName] = useState((user?.lastName || resolvedParts.slice(1).join(' ') || '').trim());
  const [dob, setDob] = useState<string | null>(initialDob);
  const [showDob, setShowDob] = useState(false);
  const [err, setErr] = useState<{ firstName?: string; lastName?: string }>({});
  const [saving, setSaving] = useState(false);
  const lastRef = useRef<TextInputInstance>(null);

  if (!user) return null;

  const initials = resolved
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const dobDate = dob ? new Date(`${dob}T12:00:00`) : null;
  const dobLabel = dobDate && !Number.isNaN(dobDate.getTime())
    ? dobDate.toLocaleDateString(lang === 'ar' ? 'ar-TN' : lang === 'en' ? 'en-GB' : 'fr-FR', {
        day: 'numeric', month: 'long', year: 'numeric',
      })
    : t('profile.dobNotSet');

  const onDobChange = (event: DateTimePickerEvent, selected?: Date) => {
    // Android fires 'dismissed' without a date; iOS uses 'set'.
    if (Platform.OS === 'android') setShowDob(false);
    if (event.type === 'set' && selected) {
      const iso = toIsoDay(selected);
      const today = toIsoDay(new Date());
      if (iso <= today) setDob(iso);
      else toast.show(t('profile.dobFuture'), undefined, 'error');
    }
  };

  const save = async () => {
    if (saving) return;
    const first = firstName.trim();
    const last = lastName.trim();
    const e: typeof err = {};
    if (!first && !last) e.firstName = t('errors.required');
    setErr(e);
    if (e.firstName) return;

    // Send only changed, supported fields — PATCH preserves the rest.
    const body: { firstName?: string; lastName?: string; dateOfBirth?: string } = {};
    if (first !== (user.firstName ?? '')) body.firstName = first;
    if (last !== (user.lastName ?? '')) body.lastName = last;
    if (dob && dob !== initialDob) body.dateOfBirth = dob;
    if (Object.keys(body).length === 0) {
      toast.show(t('profile.noChanges'), undefined, 'ok');
      return;
    }

    setSaving(true);
    try {
      await updateProfile(body);
      toast.show(t('profile.profileSaved'));
      navigation.goBack();
    } catch (x) {
      toast.show(t(`errors.${x instanceof ApiError ? x.code : 'generic'}`), undefined, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen keyboard>
      <Header title={t('profile.editProfile')} subtitle={t('profile.editSubtitle')} onBack={() => navigation.goBack()} />

      <View style={{ alignItems: 'center', marginBottom: 20 }}>
        <View style={{
          width: 96, height: 96, borderRadius: 48,
          backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
        }}>
          {user.avatarUrl ? (
            <Image source={{ uri: user.avatarUrl }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
          ) : initials ? (
            <Txt w="extra" size={34} color="#FFFFFF">{initials}</Txt>
          ) : (
            <Txt w="extra" size={34} color="#FFFFFF">?</Txt>
          )}
        </View>
      </View>

      <View style={{ gap: 14 }}>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Input
              label={t('profile.firstName')} value={firstName}
              onChangeText={(v) => { setFirstName(v); if (err.firstName) setErr({ ...err, firstName: undefined }); }}
              placeholder={t('auth.firstNamePlaceholder')} autoComplete="given-name"
              autoCapitalize="words" accessibilityLabel={t('profile.firstName')}
              returnKeyType="next" onSubmitEditing={() => lastRef.current?.focus()}
              error={err.firstName}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Input
              ref={lastRef}
              label={t('profile.lastName')} value={lastName}
              onChangeText={(v) => { setLastName(v); if (err.lastName) setErr({ ...err, lastName: undefined }); }}
              placeholder={t('auth.lastNamePlaceholder')} autoComplete="family-name"
              autoCapitalize="words" accessibilityLabel={t('profile.lastName')}
              error={err.lastName}
            />
          </View>
        </View>

        {/* Date of birth — PATCH /users/me accepts dateOfBirth (YYYY-MM-DD,
            not future). No clear action: the backend cannot unset it. */}
        <View style={{ gap: 6 }}>
          <Txt w="semibold" size={13} color={colors.textSec}>{t('profile.dateOfBirth')}</Txt>
          <Pressable
            onPress={() => setShowDob(true)}
            accessibilityRole="button"
            accessibilityLabel={t('profile.dateOfBirth')}
            style={{
              flexDirection: 'row', alignItems: 'center', gap: 10,
              backgroundColor: colors.fieldBg, borderColor: colors.fieldBorder, borderWidth: 1.2,
              borderRadius: radius.input, minHeight: 50, paddingHorizontal: 14,
            }}
          >
            <CalendarDays size={18} color={colors.textMuted} />
            <Txt size={15} color={dob ? colors.text : colors.textMuted} style={{ flex: 1 }}>
              {dobLabel}
            </Txt>
          </Pressable>
          {showDob && (
            <DateTimePicker
              value={dobDate ?? new Date(1990, 0, 1)}
              mode="date"
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              maximumDate={new Date()}
              onChange={onDobChange}
            />
          )}
        </View>

        <Button
          label={t('common.save')} onPress={() => void save()}
          loading={saving} disabled={saving}
          accessibilityLabel={t('common.save')}
        />
        <Button variant="ghost" label={t('common.cancel')} onPress={() => navigation.goBack()} disabled={saving} />
      </View>
    </Screen>
  );
}
