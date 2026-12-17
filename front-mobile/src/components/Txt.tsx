import React, { memo } from 'react';
import { Text, TextProps, TextStyle } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../hooks/useLang';
import { fontFamily, FontWeight } from '../theme/tokens';

interface Props extends TextProps {
  w?: FontWeight;
  size?: number;
  color?: string;
  align?: 'left' | 'right' | 'center' | 'start';
}

/** Texte themé : police Plus Jakarta Sans / Cairo, sens d'écriture selon la langue. */
const Txt = memo(function Txt({ w = 'regular', size = 14, color, align = 'start', style, ...rest }: Props) {
  const { colors } = useTheme();
  const { lang, rtl, dir } = useLang();
  const s: TextStyle = {
    fontFamily: fontFamily(lang, w),
    fontSize: size,
    color: color ?? colors.text,
    writingDirection: dir,
    textAlign: align === 'start' ? (rtl ? 'right' : 'left') : align,
    lineHeight: Math.round(size * (rtl ? 1.6 : 1.45)),
  };
  return <Text {...rest} style={[s, style]} />;
});
export { Txt };
