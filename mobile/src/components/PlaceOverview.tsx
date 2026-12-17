import { useState, type ReactNode } from 'react';
import { ScrollView, View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import type { Place, PlaceDetails } from '../api/client';
import { shortOverview, overviewPrice, todayHours } from '../places/overview';
import { PlaceBackdrop, type PersonalPhoto } from './PlaceBackdrop';
import { cardLayout } from './ui/layout';
import { Text } from './ui/ThemedText';
export function PlaceOverview({ place, details, photo, timezone, status, footer, fill = false, style, summaryLimit, distance }: {
  place: Place; details?: PlaceDetails; photo?: PersonalPhoto; timezone?: string; status?: string; footer?: ReactNode; fill?: boolean; summaryLimit?: number; distance?: number; style?: StyleProp<ViewStyle>;
}) {
  const window = useWindowDimensions();
  const [size, setSize] = useState({ width: window.width - 24, height: fill ? window.width - 24 : 390 });
  const layout = cardLayout(size.width, size.height);
  const line = { fontSize: layout.bodySize, lineHeight: layout.lineHeight };
  const spacing = { gap: layout.gap, justifyContent: 'space-between' as const };
  return <PlaceBackdrop photo={photo} style={[fill ? { width: '100%', aspectRatio: 1 } : { minHeight: 250 }, style]}>
    {ink => {
      const content = <>
        <Text accessibilityRole="header" adjustsFontSizeToFit minimumFontScale={.85} numberOfLines={2} style={{ color: ink.text, fontSize: layout.titleSize, lineHeight: layout.titleSize + 4, fontWeight: '700' }}>{place.name}</Text>
        <Text style={{ ...line, color: ink.muted }}>{place.address || 'Адрес не указан'}{distance !== undefined ? ` · ${(distance / 1000).toLocaleString('ru-RU', {minimumFractionDigits: 1, maximumFractionDigits: 1})} км` : ''}</Text>
        <Text style={{ ...line, color: ink.text }}>{shortOverview(place.summary, layout.compact, summaryLimit ?? (layout.condensed ? 80 : undefined))}</Text>
        {details && details.visit_minutes > 0 && <Text style={{ ...line, color: ink.text, fontWeight: '600' }}>На осмотр: {details.visit_minutes} мин.</Text>}
        <View style={{ flexDirection: 'row', gap: layout.gap }}>
          <View style={{ flex: 1, gap: 3 }}><Text style={{ color: ink.muted, fontSize: 11 }}>Время работы</Text><Text style={{ ...line, color: ink.text, fontWeight: '600' }}>{details ? todayHours(details, timezone) : 'Расписание пока недоступно'}</Text></View>
          <View style={{ flex: 1, gap: 3 }}><Text style={{ color: ink.muted, fontSize: 11 }}>Стоимость</Text><Text style={{ ...line, color: ink.text, fontWeight: '600' }}>{details ? overviewPrice(details) : 'Стоимость пока недоступна'}</Text></View>
        </View>
        {footer}
      </>;
      return <View style={{ flex: fill ? 1 : undefined, padding: layout.padding, gap: layout.gap }}
        onLayout={({ nativeEvent: { layout: { width, height } } }) => {
          setSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
        }}>
        {status && <Text style={{ alignSelf: 'flex-start', color: ink.muted, fontSize: 11, fontWeight: '600' }}>{status}</Text>}
        {fill
          ? <ScrollView nestedScrollEnabled contentContainerStyle={{ ...spacing, flexGrow: 1 }}>{content}</ScrollView>
          : <View style={spacing}>{content}</View>}
      </View>;
    }}
  </PlaceBackdrop>;
}
