import type { Lang } from '../types';

export interface Colors {
  bg: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  fieldBg: string;
  fieldBorder: string;
  text: string;
  textSec: string;
  textMuted: string;
  blue: string;
  blueSoft: string;
  navy: string;
  carmine: string;
  ok: string;
  okSoft: string;
  warn: string;
  warnSoft: string;
  danger: string;
  dangerSoft: string;
  whatsapp: string;
  overlay: string;
  shadow: string;
}

/** Fonds opaques (pas de transparence) : rendu fiable sur Android. */
export const lightColors: Colors = {
  bg: '#F0F4FA',
  surface: '#F8FAFD',
  surfaceElevated: '#FFFFFF',
  border: '#DCE5F0',
  fieldBg: '#EEF2F7',
  fieldBorder: '#D5DEEA',
  text: '#0A192F',
  textSec: '#5E6D82',
  textMuted: '#8E9BAE',
  blue: '#0B4A82',
  blueSoft: '#E3EEF9',
  navy: '#012C4E',
  carmine: '#BD221D',
  ok: '#1E9E4A',
  okSoft: '#E0F5E8',
  warn: '#C77700',
  warnSoft: '#FFF0D6',
  danger: '#BD221D',
  dangerSoft: '#FBE4E3',
  whatsapp: '#25D366',
  overlay: 'rgba(6,15,28,0.5)',
  shadow: '#0B2545',
};

export const darkColors: Colors = {
  bg: '#060D17',
  surface: '#121C2E',
  surfaceElevated: '#18263E',
  border: '#24344D',
  fieldBg: '#0E1828',
  fieldBorder: '#2A3A55',
  text: '#F2F7FC',
  textSec: '#9CAEC6',
  textMuted: '#62758F',
  blue: '#3F8FD2',
  blueSoft: '#16304D',
  navy: '#012C4E',
  carmine: '#E0463F',
  ok: '#3DD070',
  okSoft: '#12301F',
  warn: '#FFB340',
  warnSoft: '#3A2B0E',
  danger: '#E0463F',
  dangerSoft: '#3A1816',
  whatsapp: '#25D366',
  overlay: 'rgba(0,0,0,0.6)',
  shadow: '#000000',
};

export const radius = { card: 22, button: 16, input: 14, chip: 999 };

export const isRTL = (lang: Lang) => lang === 'ar';
export const getDirection = (lang: Lang): 'rtl' | 'ltr' => (isRTL(lang) ? 'rtl' : 'ltr');

export type FontWeight = 'regular' | 'medium' | 'semibold' | 'bold' | 'extra';

/** Plus Jakarta Sans (fr/en) et Cairo (arabe). */
export function fontFamily(lang: Lang, weight: FontWeight = 'regular'): string {
  if (isRTL(lang)) {
    const m: Record<FontWeight, string> = {
      regular: 'Cairo_400Regular',
      medium: 'Cairo_500Medium',
      semibold: 'Cairo_600SemiBold',
      bold: 'Cairo_700Bold',
      extra: 'Cairo_800ExtraBold',
    };
    return m[weight];
  }
  const m: Record<FontWeight, string> = {
    regular: 'PlusJakartaSans_400Regular',
    medium: 'PlusJakartaSans_500Medium',
    semibold: 'PlusJakartaSans_600SemiBold',
    bold: 'PlusJakartaSans_700Bold',
    extra: 'PlusJakartaSans_800ExtraBold',
  };
  return m[weight];
}

/** Hauteur réservée en bas pour la barre d'onglets flottante. */
export const TAB_BAR_SPACE = 120;
