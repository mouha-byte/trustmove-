import React, { memo, useRef } from 'react';
import type { ComponentRef } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../hooks/useLang';
import { fontFamily, radius } from '../theme/tokens';
import { Txt } from './Txt';
import { OTP_LENGTH, sanitizeOtp } from '../utils/emailVerification';

interface Props {
  value: string;
  onChange: (value: string) => void;
  /** Fired once the code reaches OTP_LENGTH digits (auto-submit). */
  onComplete?: (value: string) => void;
  disabled?: boolean;
  error?: boolean;
  autoFocus?: boolean;
  accessibilityLabel?: string;
}

/**
 * 6-digit OTP input. A single real TextInput (visually hidden, covering the
 * cells) captures all input — paste, backspace and keyboard types behave
 * natively on both platforms. The cells are display-only and always render
 * left-to-right so the digit order stays correct in RTL locales.
 */
const OtpInput = memo(function OtpInput({ value, onChange, onComplete, disabled, error, autoFocus, accessibilityLabel }: Props) {
  const { colors } = useTheme();
  const { lang } = useLang();
  const inputRef = useRef<ComponentRef<typeof TextInput> | null>(null);

  const handleChange = (text: string) => {
    const clean = sanitizeOtp(text);
    if (clean === value) return;
    onChange(clean);
    if (clean.length === OTP_LENGTH) onComplete?.(clean);
  };

  const border = error ? colors.danger : colors.fieldBorder;
  const activeIndex = Math.min(value.length, OTP_LENGTH - 1);

  return (
    <Pressable onPress={() => inputRef.current?.focus()} accessibilityLabel={accessibilityLabel}>
      <View style={styles.row}>
        {Array.from({ length: OTP_LENGTH }, (_, i) => {
          const filled = i < value.length;
          const isCaret = !disabled && i === activeIndex && value.length < OTP_LENGTH;
          return (
            <View
              key={i}
              style={[
                styles.cell,
                {
                  backgroundColor: colors.fieldBg,
                  borderColor: filled || isCaret ? colors.blue : border,
                  borderWidth: filled || isCaret ? 1.6 : 1.2,
                },
              ]}
            >
              {filled ? (
                <Txt w="bold" size={20} align="center" style={{ fontFamily: fontFamily(lang, 'bold') }}>
                  {value[i]}
                </Txt>
              ) : isCaret ? (
                <View style={[styles.caret, { backgroundColor: colors.blue }]} />
              ) : null}
            </View>
          );
        })}
      </View>
      <TextInput
        ref={inputRef}
        value={value}
        onChangeText={handleChange}
        keyboardType="number-pad"
        maxLength={OTP_LENGTH}
        autoFocus={autoFocus}
        editable={!disabled}
        caretHidden
        autoComplete="sms-otp"
        textContentType="oneTimeCode"
        importantForAutofill="yes"
        accessibilityLabel={accessibilityLabel}
        style={styles.hiddenInput}
      />
    </Pressable>
  );
});
export { OtpInput };

const styles = StyleSheet.create({
  // LTR keeps digit order stable in Arabic; equal cells make alignment moot.
  row: { flexDirection: 'row', gap: 8, direction: 'ltr' },
  cell: {
    flex: 1, height: 56, borderRadius: radius.input, borderWidth: 1.2,
    alignItems: 'center', justifyContent: 'center',
  },
  caret: { width: 2, height: 24, borderRadius: 1 },
  hiddenInput: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    opacity: 0.01, color: 'transparent',
  },
});
