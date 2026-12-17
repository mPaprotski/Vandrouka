import * as SecureStore from 'expo-secure-store';
import { readFix, type PositionFix } from './locate';

const key = 'vandrouka.last-position.v1';
let writes = Promise.resolve();
export const positionCache = {
  async read() {
    await writes;
    const raw = await SecureStore.getItemAsync(key);
    if (!raw) return null;
    const coords: PositionFix = JSON.parse(raw);
    if (!coords || coords.timestamp <= 0 || coords.timestamp > Date.now() + 5000) return null;
    return readFix({ coords, timestamp: coords.timestamp }, coords.timestamp);
  },
  save(fix: PositionFix | null) {
    writes = writes.catch(() => {}).then(() => fix
      ? SecureStore.setItemAsync(key, JSON.stringify(fix), { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY })
      : SecureStore.deleteItemAsync(key));
    return writes;
  },
};
