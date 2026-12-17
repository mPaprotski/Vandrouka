import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../../api/client';
import { useSession } from '../../auth/SessionProvider';
import type { SessionController } from '../../auth/session';
import { DetailSheet } from '../../components/DetailSheet';
import { PlaceInformation } from '../../components/PlaceInformation';
import { PlaceOverview } from '../../components/PlaceOverview';
import { AppButton } from '../../components/ui/AppButton';
import { ErrorState, LoadingState } from '../../components/ui/ContentState';
import { Text } from '../../components/ui/ThemedText';
import { useTheme } from '../../components/ui/theme';
import {writeSnapshot} from '../../storage/database';
import { useCachedResource } from '../../storage/useCachedResource';
import { useVisitedPlaces } from '../../hooks/useVisitedPlaces';
export default function PlaceDetailsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state, controller } = useSession();
  const owner = state.status === 'authenticated' ? state.user.id : null;
  return <OwnedPlace key={`${id}:${owner ?? 'public'}`} id={id ?? ''} owner={owner} session={controller} />;
}
function OwnedPlace({ id, owner, session }: { id: string; owner: number | null; session: SessionController }) {
  const { colors } = useTheme();
  const { height } = useWindowDimensions();
  const [more, setMore] = useState(false);
  const load = useCallback(async (signal: AbortSignal) => {
    const place = await api.getPlace(id, { signal });
    await writeSnapshot(null,'place:'+id,place).catch(()=>{});
    const cities = await api.listCities({ signal });
    return { place, city: cities.find(city => city.slug === place.city) };
  }, [id]);
  const { state, retry } = useCachedResource(null,'details:'+id,load);
  const visits = useVisitedPlaces(owner, session);
  const photoId = visits.state.status === 'ready' ? visits.state.photos.get(Number(id)) : undefined;
  return <SafeAreaView edges={['left', 'right', 'bottom']} style={{ flex: 1, backgroundColor: colors.background }}>
    <View style={{ flex: 1, padding: height < 400 ? 6 : 12, width: '100%', maxWidth: 640, alignSelf: 'center', justifyContent: 'space-between' }}>
      {state.status === 'loading' && <LoadingState message="Загружаем место…" />}
      {state.status === 'error' && <ErrorState message={state.message} requestId={state.requestId} onRetry={retry} />}
      {state.status === 'success' && <>
        <PlaceOverview fill style={{ maxHeight: 350 }} place={state.data.place} details={state.data.place} timezone={state.data.city?.timezone}
          photo={owner !== null && photoId ? { id: photoId, owner, session } : undefined}
          status={visits.state.status === 'ready' && visits.state.ids.has(Number(id)) ? '✓ Посещено' : undefined}
          />
        <View style={{paddingTop: 12}}><View style={{ flexDirection: 'row', gap: 8 }}><View style={{ flex: 1 }}><AppButton title={photoId ? "Переснять фото" : "Сделать фото"} onPress={() => router.push({ pathname: '/capture/[id]', params: { id } })} /></View><View style={{ flex: 1 }}><AppButton title="Подробнее" variant="secondary" onPress={() => setMore(true)} /></View></View></View>
        <DetailSheet visible={more} onClose={() => setMore(false)}>
          <Text style={{ fontSize: 20, fontWeight: '700' }}>{state.data.place.name}</Text>
          <Text style={{ fontSize: 14, lineHeight: 20 }}>{state.data.place.summary}</Text>
          <PlaceInformation place={state.data.place} city={state.data.city} />
        </DetailSheet>
      </>}
    </View>
  </SafeAreaView>;
}
