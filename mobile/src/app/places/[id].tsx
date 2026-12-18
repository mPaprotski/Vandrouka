import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Linking, ScrollView, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../../api/client';
import { useSession } from '../../auth/SessionProvider';
import type { SessionController } from '../../auth/session';
import { placeCity } from '../../places/catalogReads';
import details from '../../places/details.json';
import { safeSourceUrl } from '../../places/presentation';
import { jobs } from '../../sync/sender';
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
    return { place, city: await placeCity(place.city, api.listCities, signal) };
  }, [id]);
  const { state, retry } = useCachedResource(null,'details:'+id,load);
  const visits = useVisitedPlaces(owner, session);
  const photoId = visits.state.status === 'ready' ? visits.state.photos.get(Number(id)) : undefined;
  const [pending, setPending] = useState(false);
  useFocusEffect(useCallback(() => {
    if (owner === null) return;
    let active = true;
    void jobs(owner).then(rows => {
      if (active) setPending(rows.some(row => {
        const item = JSON.parse(row.payload);
        return item.place === Number(id) && !!item.photo?.uri;
      }));
    }).catch(() => { if (active) setPending(false); });
    return () => { active = false; };
  }, [owner, id]));
  const opened = pending || !!photoId || (visits.state.status === 'ready' && visits.state.ids.has(Number(id)));
  const place = state.status === 'success' ? state.data.place : undefined;
  const entry = place?.editorial ?? (place ? (details as Record<string, {story:string; website:string}>)[place.city + '/' + place.slug] : undefined);
  const website = entry?.website ? safeSourceUrl(entry.website) : null;
  return <SafeAreaView edges={['left', 'right', 'bottom']} style={{ flex: 1, backgroundColor: colors.background }}>
    <ScrollView contentContainerStyle={{ flexGrow: 1, padding: height < 400 ? 6 : 12, width: '100%', maxWidth: 640, alignSelf: 'center', gap: 12 }}>
      {state.status === 'loading' && <LoadingState message="Загружаем место…" />}
      {state.status === 'error' && <ErrorState message={state.message} requestId={state.requestId} onRetry={retry} />}
      {state.status === 'success' && <>
        <PlaceOverview fill place={state.data.place} details={state.data.place} timezone={state.data.city?.timezone}
          photo={owner !== null && photoId ? { id: photoId, owner, session } : undefined}
          status={opened ? '✓ ПОСЕЩЕНО' : undefined}
          />
        {opened ? (
          <Text selectable style={{ fontSize: 16, lineHeight: 24 }}>
            {entry?.story || 'Подробная информация пока не добавлена.'}
          </Text>
        ) : (
          <Text style={{ color: colors.secondary, fontSize: 16, lineHeight: 24 }}>
            {visits.state.status === 'loading' ? 'Проверяем посещения…' : 'Для подробной информации откройте место'}
          </Text>
        )}
        <AppButton title={opened ? "Переснять фото" : "Сделать фото"}
          onPress={() => router.push({ pathname: '/capture/[id]', params: { id } })} />
        {website && <AppButton title="Сайт достопримечательности ↗" variant="secondary"
          onPress={() => { void Linking.openURL(website).catch(() => Alert.alert('Не удалось открыть сайт')); }} />}
        <AppButton title="Адрес и условия посещения" variant="secondary" onPress={() => setMore(true)} />
        <DetailSheet visible={more} onClose={() => setMore(false)}>
          <Text style={{ fontSize: 20, fontWeight: '700' }}>{state.data.place.name}</Text>
          <PlaceInformation place={state.data.place} city={state.data.city} />
        </DetailSheet>
      </>}
    </ScrollView>
  </SafeAreaView>;
}
