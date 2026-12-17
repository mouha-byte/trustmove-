import React from 'react';
import { View } from 'react-native';
import { useTheme, useSetTheme } from '../theme/ThemeProvider';
import { useLang } from '../hooks/useLang';
import { useApp } from '../store/AppContext';
import { useToast } from '../store/Toast';
import { changeLang, LANGS } from '../i18n';
import { ApiError } from '../api';
import { Segmented } from './ui';
import { Txt } from './Txt';
import type { ThemeMode, Lang } from '../types';

export function Prefs() {
  const { colors, mode } = useTheme();
  const { setMode } = useSetTheme();
  const { t, lang } = useLang();
  const { user, updateProfile } = useApp();
  const toast = useToast();
  const onLangChange = (l: Lang) => {
    void changeLang(l);
    // Persist the preference on the account (users.locale alias). Best-effort:
    // the local language is already applied, a sync failure only warns.
    if (user?.id) {
      updateProfile({ preferredLanguage: l }).catch((e) => {
        toast.show(t(`errors.${e instanceof ApiError ? e.code : 'generic'}`), undefined, 'error');
      });
    }
  };
  return (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 6 }}>
        <Txt w="semibold" size={13} color={colors.textSec}>{t('lang.label')}</Txt>
        <Segmented<Lang>
          value={lang}
          options={LANGS.map((l: Lang) => ({ id: l, label: t(`lang.${l}`) }))}
          onChange={onLangChange}
        />
      </View>
      <View style={{ gap: 6 }}>
        <Txt w="semibold" size={13} color={colors.textSec}>{t('theme.label')}</Txt>
        <Segmented<ThemeMode>
          value={mode}
          options={(['light', 'dark', 'auto'] as ThemeMode[]).map((m) => ({ id: m, label: t(`theme.${m}`) }))}
          onChange={setMode}
        />
      </View>
    </View>
  );
}
