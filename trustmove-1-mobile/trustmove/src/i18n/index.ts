import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Localization from 'expo-localization';
import fr from './fr';
import ar from './ar';
import en from './en';
import type { Lang } from '../types';

const KEY = 'tm_v1_lang';
export const LANGS: Lang[] = ['fr', 'ar', 'en'];

function deviceLang(): Lang {
  try {
    const code = Localization.getLocales()?.[0]?.languageCode ?? 'fr';
    return (LANGS as string[]).includes(code) ? (code as Lang) : 'fr';
  } catch {
    return 'fr';
  }
}

export async function initI18n(): Promise<Lang> {
  let lang: Lang = deviceLang();
  try {
    const saved = await AsyncStorage.getItem(KEY);
    if (saved && (LANGS as string[]).includes(saved)) lang = saved as Lang;
  } catch {}
  await i18n.use(initReactI18next).init({
    resources: { fr: { translation: fr }, ar: { translation: ar }, en: { translation: en } },
    lng: lang,
    fallbackLng: 'fr',
    interpolation: { escapeValue: false },
    returnNull: false,
  });
  return lang;
}

export async function changeLang(lang: Lang) {
  await i18n.changeLanguage(lang);
  try {
    await AsyncStorage.setItem(KEY, lang);
  } catch {}
}

export default i18n;
