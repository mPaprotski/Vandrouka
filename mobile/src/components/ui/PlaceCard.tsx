import { loadPreview } from '../../places/catalogReads';
import { useCallback } from 'react';
import { Pressable, View } from 'react-native';
import { api, type Place } from '../../api/client';
import { useApiResource } from '../../hooks/useApiResource';
import { PlaceOverview } from '../PlaceOverview';
import type { PersonalPhoto } from '../PlaceBackdrop';
import { Text } from './ThemedText';
import { useTheme } from './theme';
export function PlaceCard({ place, photo, visited, onPress, hideAction = false, distance }: { place: Place; photo?: PersonalPhoto; visited?: boolean; onPress: () => void; hideAction?: boolean; distance?: number }) {
  const { colors } = useTheme();
  const load = useCallback((signal: AbortSignal) => loadPreview(() => api.getPlace(String(place.id), { signal, timeoutMs: 10000 }), signal), [place.id]);
  const resource = useApiResource(load);
  return <Pressable style={{ width: '100%', maxWidth: 640, alignSelf: 'center' }} accessibilityRole="button" accessibilityLabel={`Открыть место: ${place.name}`} onPress={onPress}>
    <PlaceOverview place={place} distance={distance} details={resource.data} photo={photo} status={visited === undefined ? undefined : visited ? '✓ Посещено' : 'Новое место'} footer={hideAction ? undefined : <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}><Text style={{ color: photo ? '#FFFFFF' : colors.primary, fontSize: 12, fontWeight: '600' }}>Подробнее →</Text>{resource.state.status === 'error' && <Text style={{ color: photo ? '#F7ECDD' : colors.secondary, fontSize: 11 }}>Данные временно недоступны</Text>}</View>} />
  </Pressable>;
}
