import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import type { SessionController } from '../auth/session';
import { PrivatePhoto } from './PrivatePhoto';
import { useTheme } from './ui/theme';
export type PersonalPhoto = { id: string; owner: number; session: SessionController };
export function PlaceBackdrop({ photo, children, style }: { photo?: PersonalPhoto; children: (ink: { text: string; muted: string }) => ReactNode; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  return <View style={[{ backgroundColor: photo ? colors.scrim : colors.surface, borderRadius: 16, overflow: 'hidden', borderWidth: 1, borderColor: colors.border }, style]}>
    {photo && <><PrivatePhoto key={`${photo.owner}:${photo.id}`} {...photo} background style={StyleSheet.absoluteFill} /><View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.68)' }]} /></>}
    {children({ text: photo ? '#FFFFFF' : colors.primary, muted: photo ? '#F7ECDD' : colors.secondary })}
  </View>;
}
