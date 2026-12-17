import { Text } from '../../components/ui/ThemedText';
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { router } from 'expo-router';
import { usePlaces } from '../../places/usePlaces';
import { useSession } from '../../auth/SessionProvider';
import { SectionScreen } from '../../components/SectionScreen';
import { AppButton } from '../../components/ui/AppButton';
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/ContentState';
import { useTheme } from '../../components/ui/theme';
import { useForegroundLocation } from '../../hooks/useForegroundLocation';
import { nearbyPlaces } from '../../places/nearby';
export default function NearbyCamera() {
  const { colors } = useTheme();
  const session = useSession();
  const [settingsError, setSettingsError] = useState<string>();
  const catalog = usePlaces(), location = useForegroundLocation();
  const nearby = location.state.status === 'success' ? nearbyPlaces(catalog.data ?? [], location.state.fix) : [];
  return <SectionScreen title="Камера" description="Выберите место рядом, затем сделайте снимок. Геопозиция определится во время съёмки." city={null}>
    {session.state.status === 'loading' && <LoadingState message="Проверяем сессию…" />}
    {session.state.status === 'guest' && <AppButton title="Войти для сохранения фото" onPress={() => router.push('/auth')} />}
    {session.state.status === 'error' && <ErrorState message={session.state.message} onRetry={() => void session.controller.resume()} />}
    {catalog.state.status === 'loading' && !catalog.data && <LoadingState />}
    {catalog.offline && <AppButton title="Места с устройства · Обновить" onPress={catalog.retry} />}
    {!catalog.data && catalog.state.status === 'error' && <ErrorState message={catalog.state.message} onRetry={catalog.retry} />}
    <AppButton variant={session.state.status === 'guest' ? 'secondary' : 'primary'} title="Найти места в радиусе 100 м"  loading={location.state.status === 'loading'} onPress={() => void location.locate()} />
    {location.state.status === 'error' && <><ErrorState message={location.state.message} onRetry={() => void location.locate()} />{location.state.blocked && <AppButton title="Настройки геолокации" onPress={() => void Linking.openSettings().catch(() => setSettingsError('Не удалось открыть настройки. Откройте настройки геолокации телефона вручную.'))} />}</>}
    {settingsError && <Text accessibilityRole="alert" style={{ color: colors.error }}>{settingsError}</Text>}
    {location.state.status === 'success' && <>
      <Text style={{ color: colors.secondary }}>Точность GPS: {location.state.fix.accuracy === null ? 'неизвестна' : `около ${Math.ceil(location.state.fix.accuracy)} м`}. Расстояния предварительные.</Text>
      {catalog.data && !nearby.length && <EmptyState title="В радиусе 100 м нет мест" description="Подойдите ближе к месту из каталога и обновите положение." />}
      {nearby.map(({ place, distance }) => <View key={place.id} style={{ backgroundColor: colors.surface, borderRadius: 16, borderColor: colors.border, borderWidth: 1, padding: 16, gap: 12 }}>
        <Text style={{ color: colors.primary, fontSize: 20, fontWeight: '700' }}>{place.name}</Text>
        <Text style={{ color: colors.secondary }}>{Math.round(distance)} м от вас</Text>
        <AppButton title="Сфотографировать место" onPress={() => router.push({ pathname: '/capture/[id]', params: { id: String(place.id) } })} />
      </View>)}
    </>}
    <AppButton title="Выбрать место на карте" variant="secondary" onPress={() => router.navigate('/explore')} />
  </SectionScreen>;
}
