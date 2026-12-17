import {usePendingPlaces} from '../../sync/engine';
import { BackgroundButton } from '../../location/background';
import { Text } from '../../components/ui/ThemedText';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { ApiError } from '../../api/errors';
import { useSession } from '../../auth/SessionProvider';
import type { SessionController } from '../../auth/session';
import { getApiBaseUrl } from '../../config/api';
import { clearWalks, walkStorage } from '../../walks/storage';
import { acceptServerWalk, queueWalkAction, syncWalk } from '../../walks/diary';
import { mapWalk } from '../../walks/geometry';
import { getMapboxToken } from '../../map/document';
import { PlacesMap } from '../../components/PlacesMap';
import { elapsedWalk, walkNeedsSync, type SavedWalk } from '../../walks/session';
import { duration, distance, walkTime } from '../../walks/format';
import { SectionScreen } from '../../components/SectionScreen';
import { AppButton } from '../../components/ui/AppButton';
import { WalkStopList } from '../../components/walks/WalkStopList';

export default function ActiveWalk() {
  const { state, controller } = useSession();
  if (state.status !== 'authenticated') return <SectionScreen title="Моя прогулка"><Text>Для продолжения войдите в свой аккаунт.</Text><AppButton title="Войти" onPress={() => router.push('/auth')} /></SectionScreen>;
  return <OwnedWalk key={state.user.id} owner={state.user.id} session={controller} />;
}
function OwnedWalk({ owner, session }: { owner: number; session: SessionController }) {
  const [walk, setWalk] = useState<SavedWalk | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [conflict, setConflict] = useState(false), [accepting, setAccepting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [busy, setBusy] = useState(false), [syncing, setSyncing] = useState(false), [finishing, setFinishing] = useState(false);
  const [now, setNow] = useState(() => Date.now()), [showMap, setShowMap] = useState(false);
  const saving = useRef(false), mounted = useRef(false), refreshing = useRef(false), epoch = useRef(0);
  const store = walkStorage(owner);
  const report = useCallback((cause: unknown) => {
    if (cause instanceof ApiError && cause.kind === 'cancelled') return;
    setError(cause instanceof Error ? cause.message : 'Не удалось синхронизировать прогулку.');
    setConflict(cause instanceof ApiError && cause.code === 'walk_conflict');
  }, []);
  const loadCache = useCallback(async () => {
    const version = epoch.current;
    const cached = await store.read();
    if (mounted.current && version === epoch.current) {
      setWalk(old => old?.id === cached?.id && old?.revision === cached?.revision ? old : cached);
      setLoading(false);
    }
  }, [store]);
  const refresh = useCallback(async () => {
    if (refreshing.current || saving.current || !mounted.current) return;
    const version = epoch.current;
    refreshing.current = true; setSyncing(true);
    try {
      await loadCache();
      await syncWalk(owner, session);
      if (mounted.current && version === epoch.current) { await loadCache(); setError(''); setConflict(false); }
    } catch (cause) { if (mounted.current && version === epoch.current) report(cause); }
    finally {
      refreshing.current = false;
      if (mounted.current) { setLoading(false); setSyncing(false); }
    }
  }, [owner, session, report, loadCache]);
  useFocusEffect(useCallback(() => {
    mounted.current = true; epoch.current++;
    setBusy(saving.current);
    void loadCache().catch(report);
    void refresh();
    const unsubscribe = store.subscribe(() => {
      if (!store.isClosed()) void loadCache().catch(report);
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') { setNow(Date.now()); void refresh(); }
    }, 15000);
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') { setNow(Date.now()); void refresh(); }
    });
    return () => { mounted.current = false; epoch.current++; clearInterval(timer); listener.remove(); unsubscribe(); };
  }, [refresh, loadCache, report, store]));
  async function action(kind: 'pause' | 'resume' | 'finish') {
    if (!walk || saving.current || conflict) return;
    const version = epoch.current;
    saving.current = true; setBusy(true); setError('');
    try {
      const queued = await queueWalkAction(owner, walk.id, kind);
      if (mounted.current && version === epoch.current) { setWalk(queued); setFinishing(false); setNow(Date.now()); }
    } catch (cause) { if (mounted.current && version === epoch.current) report(cause); }
    finally {
      saving.current = false;
      if (mounted.current) { setBusy(false); void refresh(); }
    }
  }
  async function acceptServer() {
    if (saving.current) return;
    const version = epoch.current;
    saving.current = true; setBusy(true);
    try {
      const remote = await acceptServerWalk(owner, session);
      if (mounted.current && version === epoch.current) { setWalk(remote); setConflict(false); setAccepting(false); setError(''); }
    } catch (cause) { if (mounted.current && version === epoch.current) report(cause); }
    finally { saving.current = false; if (mounted.current) setBusy(false); }
  }
  const waiting=usePendingPlaces(owner);
  const next = walk?.variant.stops.find(s => walk.visits[String(s.place_id)] === undefined && !waiting.has(s.place_id));
  const shape = useMemo(() => walk ? mapWalk(walk.request, walk.variant) : null, [walk]);
  const points = useMemo(() => walk?.variant.stops.map((s, i) => ({ id: s.place_id, name: s.name, lat: s.location.lat, lon: s.location.lon, order: i + 1,  visited: walk.visits[String(s.place_id)] !== undefined || waiting.has(s.place_id) })) ?? [], [walk,waiting]);
  const pending = walkNeedsSync(walk);
  return <SectionScreen title={walk?.status === 'finished' ? 'Итоги прогулки' : 'Моя прогулка'}>
    {syncing && <Text accessibilityLiveRegion="polite">Синхронизируем прогулку…</Text>}
    {loading && <Text>Восстанавливаем прогулку…</Text>}
    {pending && <Text>Ожидает синхронизации. Сохранённые действия останутся на этом телефоне до подтверждения сервером.</Text>}
    {error ? <><Text accessibilityRole="alert">{error}</Text><AppButton title="Повторить синхронизацию" disabled={busy || syncing} onPress={() => void refresh()} /></> : null}
    {error && !busy && <>
      {!resetting ? <AppButton title="Сбросить локальную копию" variant="secondary" onPress={() => setResetting(true)} /> : <>
        <Text>Несинхронизированные действия и локальная прогулка будут удалены с телефона. Записи на сервере останутся в дневнике.</Text>
        <AppButton title="Подтверждаю сброс локальной копии" onPress={() => {
          if (saving.current) return;
          epoch.current++;
          saving.current = true; setBusy(true);
          void clearWalks(getApiBaseUrl(), owner).then(() => {
            if (mounted.current) { setWalk(null); setResetting(false); setConflict(false); }
          }).catch(report).finally(() => {
            saving.current = false;
            if (mounted.current) { setBusy(false); void refresh(); }
          });
        }} />
        <AppButton title="Отмена" variant="secondary" onPress={() => setResetting(false)} />
      </>}
    </>}
    {conflict && <>
      <Text>На сервере другая версия прогулки. Можно принять её состояние. Локальные несинхронизированные действия будут сброшены. Часть отправленных действий могла уже сохраниться на сервере.</Text>
      {!accepting ? <AppButton title="Загрузить состояние с сервера" onPress={() => setAccepting(true)} /> : <>
        <AppButton title="Подтверждаю замену локального состояния" loading={busy} onPress={() => void acceptServer()} />
        <AppButton title="Оставить локальные данные" variant="secondary" disabled={busy} onPress={() => setAccepting(false)} />
      </>}
    </>}
    {!loading && !error && !walk && <><Text>Текущей прогулки пока нет.</Text><AppButton title="Спланировать прогулку" onPress={() => router.replace('/walks')} /></>}
    {walk && <>
      <Text>Подтверждено мест — {Object.keys(walk.visits).length} из {walk.variant.stops.length}</Text>
      <Text>{walk.request.travel_mode === 'cycling' ? 'На велосипеде' : 'Пешком'}. Начало по плану — {walkTime(walk.request.start_at, walk.timezone)}.</Text>
      <Text>Фактическое начало — {walkTime(new Date(walk.startedAt).toISOString(), walk.timezone)}.</Text>
      <Text>Время без пауз — {duration(elapsedWalk(walk, now) / 1000)}. Плановая длина — {distance(walk.variant.totals.distance_m)}.</Text>
      {walk.status === 'paused' && <Text>Прогулка на паузе</Text>}
      {walk.status === 'active' && next && <>
        <Text>Следующая остановка — {next.name}</Text>
        <AppButton title="Открыть место" onPress={() => router.push({ pathname: '/places/[id]', params: { id: next.place_id } })} />
        <AppButton title="Подтвердить посещение" disabled={conflict} onPress={() => router.push({ pathname: '/capture/[id]', params: { id: next.place_id, walkId: walk.id } })} />
      </>}
      {!next && walk.status !== 'finished' && <Text>{walk.variant.stops.every(stop=>walk.visits[String(stop.place_id)]!==undefined)?'Все остановки подтверждены. Можно завершить прогулку.':'Остановки ожидают подтверждения сервером.'}</Text>}
      {walk.status === 'active' && <BackgroundButton owner={owner} />}
      {walk.status === 'active' && <AppButton title="Пауза" disabled={conflict} loading={busy} onPress={() => void action('pause')} />}
      {walk.status === 'paused' && <AppButton title="Продолжить" disabled={conflict} loading={busy} onPress={() => void action('resume')} />}
      {walk.status !== 'finished' && !finishing && <AppButton title="Завершить прогулку" disabled={busy || conflict} variant="secondary" onPress={() => setFinishing(true)} />}
      {finishing && <>
        <Text>Подтверждено {Object.keys(walk.visits).length} из {walk.variant.stops.length}. Завершить прогулку?</Text>
        <AppButton title="Завершить" loading={busy} disabled={conflict} onPress={() => void action('finish')} />
        <AppButton title="Продолжить прогулку" disabled={busy} variant="secondary" onPress={() => setFinishing(false)} />
      </>}
      <AppButton title={showMap ? 'Показать список' : 'Показать карту'} variant="secondary" onPress={() => setShowMap(!showMap)} />
      {showMap && shape && <View style={{ height: 440 }}><PlacesMap token={getMapboxToken()} places={points} route={shape.route} onShowList={() => setShowMap(false)} onSelect={id => router.push({ pathname: '/places/[id]', params: { id } })} /></View>}
      {!showMap && <WalkStopList stops={walk.variant.stops} timezone={walk.timezone} visits={walk.visits}
        onConfirm={walk.status === 'active' && !conflict ? id => router.push({ pathname: '/capture/[id]', params: { id, walkId: walk.id } }) : undefined} />}
      {walk.status === 'finished' && <AppButton title="Новая прогулка" disabled={!!pending || conflict} onPress={() => router.replace('/walks')} />}
    </>}
    <AppButton title="Мои прогулки" variant="secondary" onPress={() => router.push('/walks/history')} />
  </SectionScreen>;
}
