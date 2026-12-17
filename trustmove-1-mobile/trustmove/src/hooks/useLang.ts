import { useTranslation } from 'react-i18next';
import type { Lang } from '../types';
import { getDirection, isRTL } from '../theme/tokens';

export function useLang() {
  const { t, i18n } = useTranslation();
  const lang = (i18n.language || 'fr') as Lang;
  return { t, lang, rtl: isRTL(lang), dir: getDirection(lang) };
}
