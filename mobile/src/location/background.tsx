import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { useEffect, useState } from 'react';
import { Alert, AppState, Platform } from 'react-native';
import { useSession } from '../auth/SessionProvider';
import { AppButton } from '../components/ui/AppButton';
import { walkStorage } from '../walks/storage';
import { readFix } from './locate';
import { positionCache } from './storage';

const task = 'vandrouka.walk.location.v1';
if (Platform.OS !== 'web') {
  TaskManager.defineTask<{ locations: Location.LocationObject[] }>(task, async ({ data, error }) => {
    if (error || !data?.locations?.length || AppState.currentState === 'active') return;
    const fix = readFix(data.locations[data.locations.length - 1]);
    if (fix && fix.timestamp > ((await positionCache.read())?.timestamp ?? 0)) await positionCache.save(fix);
  });
}

// Serialize native registration and removal across account and walk changes.
let queue = Promise.resolve();
function reconcile(owner: number | null) {
  const work = queue.then(async () => {
    if (Platform.OS === 'web' || !await TaskManager.isAvailableAsync()) return;
    const running = await Location.hasStartedLocationUpdatesAsync(task);
    let active = false;
    try {
      active = owner !== null && (await walkStorage(owner).read())?.status === 'active'
        && (await Location.getBackgroundPermissionsAsync()).granted;
    } catch { active = false; }
    if (running && !active) await Location.stopLocationUpdatesAsync(task);
    if (!running && active && AppState.currentState === 'active') {
      await Location.startLocationUpdatesAsync(task, {
        accuracy: Location.Accuracy.Balanced, distanceInterval: 10, timeInterval: 15000,
        showsBackgroundLocationIndicator: true,
        foregroundService: {
          notificationTitle: 'Вандроўка · Прогулка',
          notificationBody: 'Обновляем ваше положение во время прогулки.',
          killServiceOnDestroy: true,
        },
      });
    }
  });
  queue = work.catch(() => {});
  return work;
}

export function BackgroundWalkTracking() {
  const { state } = useSession();
  const owner = state.status === 'authenticated' ? state.user.id : null;
  useEffect(() => {
    const refresh = () => { void reconcile(owner).catch(() => {}); };
    const unsubscribe = owner === null ? undefined : walkStorage(owner).subscribe(refresh);
    const listener = AppState.addEventListener('change', next => { if (next === 'active') refresh(); });
    refresh();
    return () => { unsubscribe?.(); listener.remove(); };
  }, [owner]);
  return null;
}

export function BackgroundButton({ owner }: { owner: number }) {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void reconcile(owner).then(() => Location.hasStartedLocationUpdatesAsync(task)).then(setEnabled).catch(() => {});
  }, [owner]);
  if (Platform.OS === 'web' || enabled) return null;
  async function enable() {
    setBusy(true);
    try {
      if (!await TaskManager.isAvailableAsync()) throw Error();
      const foreground = await Location.requestForegroundPermissionsAsync();
      if (!foreground.granted || !(await Location.requestBackgroundPermissionsAsync()).granted) {
        Alert.alert('Геолокация', 'Для работы при заблокированном экране разрешите доступ «Всегда» в настройках телефона.');
        return;
      }
      await reconcile(owner);
      if (!await Location.hasStartedLocationUpdatesAsync(task)) throw Error();
      setEnabled(true);
    } catch { Alert.alert('Не удалось включить фоновую геолокацию', 'Проверьте разрешения и используйте установленную сборку Вандроўки.'); }
    finally { setBusy(false); }
  }
  return <AppButton title="Включить GPS в фоне" variant="secondary" loading={busy} onPress={() =>
    Alert.alert('GPS во время прогулок', 'При разрешении «Всегда» Вандроўка обновляет последнюю позицию даже с выключенным экраном. На паузе и после завершения прогулки фоновое отслеживание остановится.', [
      { text: 'Отмена', style: 'cancel' }, { text: 'Продолжить', onPress: () => void enable() },
    ])} />;
}
