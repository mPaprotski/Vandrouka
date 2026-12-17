import { readFix, type LocationProvider, type PositionFix } from './locate.ts';

type State = { status: 'idle' | 'loading' } | { status: 'success'; fix: PositionFix }
  | { status: 'error'; message: string; blocked: boolean };
type Snapshot = { state: State; position: PositionFix | null };
type Cache = { read(): Promise<PositionFix | null>; save(fix: PositionFix | null): Promise<void> };

export function createTracker(provider: LocationProvider, cache: Cache) {
  let snapshot: Snapshot = { state: { status: 'idle' }, position: null };
  const listeners = new Set<() => void>();
  let generation = 0, checking = false, started = 0, saved = 0;
  let denied = false;
  let watcher: { remove(): void } | undefined;
  function publish(state: State, position = snapshot.position) {
    snapshot = { state, position };
    listeners.forEach(fn => fn());
  }
  function stop(preserve = false) {
    generation++;
    checking = false;
    watcher?.remove();
    watcher = undefined;
    if (!preserve) publish({ status: 'idle' }, null);
  }
  function fail(message: string, blocked = false) {
    generation++;
    checking = false;
    watcher?.remove();
    watcher = undefined;
    publish({ status: 'error', message, blocked });
  }
  async function check(request = false) {
    if (checking) return;
    checking = true;
    const version = generation;
    if (snapshot.state.status === 'idle') publish({ status: 'loading' });
    const unavailable = () => {
      if (version === generation) fail('Нет свежих координат. Повторяем поиск GPS…');
    };
    try {
      let permission = await provider.getForegroundPermissionsAsync();
      if (version !== generation) return;
      if (request && !permission.granted && permission.canAskAgain) {
        permission = await provider.requestForegroundPermissionsAsync();
        if (version !== generation) return;
      }
      if (!permission.granted) {
        if (denied && snapshot.state.status === 'error' && snapshot.state.blocked === !permission.canAskAgain) return;
        denied = true;
        saved = 0;
        publish({ status: 'idle' }, null);
        void cache.save(null).catch(() => {});
        fail('Разрешите доступ к геолокации.', !permission.canAskAgain);
        return;
      }
      denied = false;
      if (!snapshot.position) {
        const last = await cache.read().catch(() => null);
        if (version !== generation) return;
        if (last && !snapshot.position) publish(snapshot.state, last);
      }
      const enabled = await provider.hasServicesEnabledAsync();
      if (version !== generation) return;
      if (!enabled) return fail('Геолокация выключена. Включите её в настройках телефона.');
      if (watcher) {
        const last = snapshot.state.status === 'success' ? snapshot.state.fix.timestamp : started;
        if (Date.now() - last > 30000) unavailable();
        return;
      }
      started = Date.now();
      publish({ status: 'loading' });
      const subscription = await provider.watch(value => {
        if (version !== generation) return;
        const fix = readFix(value);
        if (!fix || fix.timestamp < (snapshot.position?.timestamp ?? 0)) return;
        publish({ status: 'success', fix }, fix);
        if (fix.timestamp - saved >= 10000) {
          saved = fix.timestamp;
          void cache.save(fix).catch(() => {});
        }
      }, unavailable);
      if (version === generation) watcher = subscription;
      else subscription.remove();
    } catch { unavailable(); }
    finally { if (version === generation) checking = false; }
  }
  return {
    check, stop, getSnapshot: () => snapshot,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}
