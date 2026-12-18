import { Text } from '../../../components/ui/ThemedText';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../../../api/client';
import { useSession } from '../../../auth/SessionProvider';
import type { SessionController } from '../../../auth/session';
import { SectionScreen } from '../../../components/SectionScreen';
import { AppButton } from '../../../components/ui/AppButton';
import { ErrorState, LoadingState } from '../../../components/ui/ContentState';
import { useTheme } from '../../../components/ui/theme';
import { PrivatePhoto } from '../../../components/PrivatePhoto';
import { PlacesMap } from '../../../components/PlacesMap';
import { WalkStopList } from '../../../components/walks/WalkStopList';
import { useCachedResource } from '../../../storage/useCachedResource';
import { getApiBaseUrl } from '../../../config/api';
import { getMapboxToken } from '../../../map/document';
import { localDiaryWalk, type DiaryWalk } from '../../../walks/diaryDecode';
import { mapWalk } from '../../../walks/geometry';
import { elapsedWalk } from '../../../walks/session';
import { visitDateLabel } from '../../../history/photo';
import { distance, duration, walkTime } from '../../../walks/format';

export default function WalkDetails() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state, controller } = useSession();
  if (state.status === 'loading') return <SectionScreen title="Прогулка"><LoadingState message="Проверяем сессию…" /></SectionScreen>;
  if (state.status === 'error') return <SectionScreen title="Прогулка"><ErrorState message={state.message} requestId={state.requestId} onRetry={() => void controller.resume()} /></SectionScreen>;
  if (state.status !== 'authenticated') return <SectionScreen title="Прогулка"><Text>Войдите, чтобы посмотреть прогулку.</Text><AppButton title="Войти" onPress={() => router.push('/auth')} /></SectionScreen>;
  if (typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) return <SectionScreen title="Прогулка недоступна">
    <Text>Откройте прогулку из своего дневника.</Text><AppButton title="Мои прогулки" onPress={() => router.navigate('/walks/history')} />
  </SectionScreen>;
  return <OwnedDetails key={`${state.user.id}:${id}`} id={id} owner={state.user.id} session={controller} />;
}

function OwnedDetails({ id, owner, session }: { id: string; owner: number; session: SessionController }) {
  const load = useCallback((signal: AbortSignal) => session.withAccess(token => api.walks.get(id, token, { signal }), owner), [id, owner, session]);
  const { state, retry } = useCachedResource(owner,'walk:'+id,load);
  if (state.status === 'success') return <DiaryContent walk={state.data} owner={owner} session={session} onRefresh={retry} />;
  return <SectionScreen title="Дневник прогулки">
    {state.status === 'loading' ? <LoadingState message="Загружаем прогулку…" />
      : <ErrorState message={state.message} requestId={state.requestId} onRetry={retry} />}
    <AppButton title="Мои прогулки" variant="secondary" onPress={() => router.navigate('/walks/history')} />
  </SectionScreen>;
}

function DiaryContent({ walk, owner, session, onRefresh }: { walk: DiaryWalk; owner: number; session: SessionController; onRefresh: () => void }) {
const styles = useStyles();

  const [now, setNow] = useState(() => Date.now());
  const [view, setView] = useState<'map' | 'list'>('list');
  const [photo, setPhoto] = useState<string>(), [selectedId, setSelectedId] = useState<number>();
  const local = useMemo(() => localDiaryWalk(walk, getApiBaseUrl(), owner), [walk, owner]);
  const shape = useMemo(() => mapWalk(walk.request, walk.variant, selectedId), [walk, selectedId]);
  const progressById = useMemo(() => new Map(walk.stops.map(stop => [stop.place_id, stop])), [walk]);
  const points = useMemo(() => walk.variant.stops.map((stop, index) => ({
    id: stop.place_id, name: stop.name, lat: stop.location.lat, lon: stop.location.lon, order: index + 1,
    visited: progressById.get(stop.place_id)?.completed, selected: stop.place_id === selectedId,
  })), [walk, progressById, selectedId]);
  const selected = walk.variant.stops.find(stop => stop.place_id === selectedId);
  useFocusEffect(useCallback(() => {
    setNow(Date.now());
    if (walk.status !== 'active') return;
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, [walk.status]));

  return <SectionScreen title="Дневник прогулки">
    <View style={styles.summary}>
      <Text style={styles.title}>{walk.request.travel_mode === 'cycling' ? 'На велосипеде' : 'Пешком'} · {{ active: 'Идёт прогулка', paused: 'На паузе', finished: 'Завершена' }[walk.status]}</Text>
      <Text style={styles.text}>Начало по плану — {walkTime(walk.request.start_at, walk.timezone)}</Text>
      <Text style={styles.text}>Фактическое начало — {walkTime(walk.started_at, walk.timezone)}</Text>
      {walk.finished_at && <Text style={styles.text}>Завершение — {walkTime(walk.finished_at, walk.timezone)}</Text>}
      <Text style={styles.text}>Время без пауз — {duration(elapsedWalk(local, now) / 1000)}</Text>
      <Text style={styles.text}>Посещено {walk.stops.filter(stop => stop.completed).length} из {walk.stops.length} мест</Text>
      <Text style={styles.text}>Длина маршрута по плану — {distance(walk.variant.totals.distance_m)}</Text>
    </View>
    {walk.status !== 'finished' && <AppButton title="Продолжить прогулку" onPress={() => router.navigate('/walks/active')} />}
    <View style={styles.switcher}>
      <AppButton title="Карта" variant={view === 'map' ? 'primary' : 'secondary'} onPress={() => setView('map')} />
      <AppButton title="Остановки" variant={view === 'list' ? 'primary' : 'secondary'} onPress={() => setView('list')} />
    </View>
    {view === 'map' && <>
      {shape.incomplete && <Text style={styles.text}>{shape.route.lines.length ? 'Показана часть линии маршрута.' : 'Линия маршрута недоступна.'} Все остановки доступны в списке.</Text>}
      <View style={styles.map}><PlacesMap token={getMapboxToken()} places={points} route={shape.route}
        onShowList={() => setView('list')} onSelect={setSelectedId} /></View>
      {selected && <>
        <Text style={styles.title}>Остановка {walk.variant.stops.indexOf(selected) + 1} — {selected.name}</Text>
        <AppButton title="Открыть место" onPress={() => router.push({ pathname: '/places/[id]', params: { id: selected.place_id } })} />
      </>}
    </>}
    {view === 'list' && <WalkStopList stops={walk.variant.stops} timezone={walk.timezone} visits={local.visits} selectedId={selectedId}
      onSelect={id => { setSelectedId(id); setView('map'); }}
      renderDetails={stop => {
        const progress = progressById.get(stop.place_id)!;
        return <>
          {!progress.completed && <Text style={styles.text}>Посещение не подтверждено</Text>}
          {progress.completed && progress.visit_id === null && <Text style={styles.text}>Запись посещения скрыта из истории</Text>}
          {progress.confirmed_at && <Text style={styles.text}>{visitDateLabel(progress.captured_at, progress.confirmed_at, walk.timezone)}</Text>}
          {progress.completed && progress.visit_id !== null && !progress.photo_id && <Text style={styles.text}>Фото недоступно</Text>}
          {progress.photo_id && <AppButton title={photo === progress.photo_id ? 'Скрыть фото' : 'Посмотреть фото'}
            accessibilityLabel={`${photo === progress.photo_id ? 'Скрыть' : 'Посмотреть'} фото места ${stop.name}`} variant="secondary"
            onPress={() => setPhoto(photo === progress.photo_id ? undefined : progress.photo_id!)} />}
          {photo && photo === progress.photo_id && <PrivatePhoto key={photo} id={photo} owner={owner} session={session} style={styles.photo} />}
        </>;
      }} />}
    <AppButton title="Обновить прогулку" variant="secondary" onPress={onRefresh} />
    <AppButton title="Мои прогулки" variant="secondary" onPress={() => router.navigate('/walks/history')} />
  </SectionScreen>;
}
function useStyles() { const { colors } = useTheme(); return StyleSheet.create({
  summary: { padding: 20, gap: 12, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  title: { fontSize: 20, fontWeight: '600', color: colors.primary },
  text: { fontSize: 16, lineHeight: 24, color: colors.secondary },
  switcher: { flexDirection: 'row', gap: 12 },
  map: { height: 440 },
  photo: { width: '100%', height: 360, borderRadius: 16 },
}); }
