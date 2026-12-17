import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Check, ChevronDown } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../hooks/useLang';
import { radius } from '../theme/tokens';
import { Txt } from './Txt';
import { Sheet } from './ui';

export function Select({ label, value, options, onChange, error }: {
  label: string; value: string; options: { id: string; label: string }[]; onChange: (id: string) => void; error?: string | null;
}) {
  const { colors } = useTheme();
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  const cur = options.find((o) => o.id === value);
  return (
    <View style={{ gap: 6 }}>
      <Txt w="semibold" size={13} color={colors.textSec}>{label}</Txt>
      <Pressable
        onPress={() => setOpen(true)}
        style={{
          minHeight: 50, borderRadius: radius.input, borderWidth: 1.2, paddingHorizontal: 14, flexDirection: 'row',
          alignItems: 'center', justifyContent: 'space-between', gap: 8, backgroundColor: colors.fieldBg,
          borderColor: error ? colors.danger : colors.fieldBorder,
        }}
      >
        <Txt w="medium" size={15} color={cur ? colors.text : colors.textMuted} style={{ flex: 1 }} numberOfLines={1}>
          {cur ? cur.label : t('common.select')}
        </Txt>
        <ChevronDown size={18} color={colors.textMuted} />
      </Pressable>
      {!!error && <Txt size={12} color={colors.danger}>{error}</Txt>}
      <Sheet visible={open} onClose={() => setOpen(false)} title={label}>
        {options.map((o) => {
          const active = o.id === value;
          return (
            <Pressable
              key={o.id}
              onPress={() => { onChange(o.id); setOpen(false); }}
              style={{
                flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 14, borderRadius: 14,
                backgroundColor: active ? colors.blueSoft : colors.fieldBg,
              }}
            >
              <Txt w={active ? 'bold' : 'medium'} size={14.5} color={active ? colors.blue : colors.text}>{o.label}</Txt>
              {active && <Check size={18} color={colors.blue} />}
            </Pressable>
          );
        })}
      </Sheet>
    </View>
  );
}
