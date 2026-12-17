import { usePathname } from 'expo-router';
import * as Location from 'expo-location';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { createTracker } from '../location/tracker';
import { positionCache } from '../location/storage';

let interval = 2000;
const tracker = createTracker({
  hasServicesEnabledAsync: Location.hasServicesEnabledAsync,
  getForegroundPermissionsAsync: Location.getForegroundPermissionsAsync,
  requestForegroundPermissionsAsync: Location.requestForegroundPermissionsAsync,
  watch: (callback, error) => Location.watchPositionAsync({
    accuracy: interval > 2000 ? Location.Accuracy.Balanced : Location.Accuracy.High, timeInterval: interval, distanceInterval: 0,
  }, callback, error),
}, positionCache);

const locate = () => tracker.check(true);

export function LocationTracking() {
  const path = usePathname();
  const target = /^\/(camera|capture|walks\/active)(\/|$)/.test(path) ? 1000
    : /^\/(profile|visits|auth|register|account-methods)$/.test(path) ? 10000 : 2000;
  useEffect(() => {
    if (interval === target) return;
    interval = target;
    if (AppState.currentState === 'active' && tracker.getSnapshot().state.status === 'success') {
      tracker.stop(true);
      void tracker.check();
    }
  }, [target]);
  useEffect(() => {
    let first = true;
    const update = () => {
      if (AppState.currentState !== 'active') return tracker.stop();
      void tracker.check(first);
      first = false;
    };
    update();
    const listener = AppState.addEventListener('change', update);
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void tracker.check();
    }, 5000);
    return () => { clearInterval(timer); listener.remove(); tracker.stop(); };
  }, []);
  return null;
}

export function useForegroundLocation() {
  const snapshot = useSyncExternalStore(tracker.subscribe, tracker.getSnapshot, tracker.getSnapshot);
  return { ...snapshot, locate };
}
