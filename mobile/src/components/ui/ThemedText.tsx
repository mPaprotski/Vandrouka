import { useState } from 'react';
import { Text as NativeText, TextInput as NativeInput, StyleSheet, type TextProps, type TextInputProps } from 'react-native';
import { useTheme } from './theme';

export function Text({ style, ...props }: TextProps) {
  const { colors } = useTheme();
  const flat = StyleSheet.flatten(style);
  const weight = flat?.fontWeight === 'bold' ? 700 : Number(flat?.fontWeight ?? 400);
  const fontFamily = flat?.fontFamily ?? ((flat?.fontSize ?? 0) >= 24 && weight >= 600
    ? 'PTSerif_700Bold'
    : weight >= 700 ? 'GolosText_700Bold' : weight >= 500 ? 'GolosText_500Medium' : 'GolosText_400Regular');
  // Each bundled file is its own family. Avoid synthetic bold on Android.
  return <NativeText {...props} style={[{ color: colors.primary }, style, { fontFamily, fontWeight: 'normal' }]} />;
}

export function TextInput({ style, placeholderTextColor, onFocus, onBlur, ...props }: TextInputProps) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  return <NativeInput {...props} testID={props.testID ?? props.accessibilityLabel}
    onFocus={event => { setFocused(true); onFocus?.(event); }}
    onBlur={event => { setFocused(false); onBlur?.(event); }}
    placeholderTextColor={placeholderTextColor ?? colors.secondary}
    style={[{ color: colors.primary, fontFamily: 'GolosText_400Regular', fontSize: 14,
      backgroundColor: colors.surface, padding: 12, borderWidth: 1, borderColor: colors.border },
      style, { borderRadius: 6, minHeight: Math.max(48, Number(StyleSheet.flatten(style)?.minHeight) || 0) },
      focused && { borderColor: colors.focus }]} />;
}
