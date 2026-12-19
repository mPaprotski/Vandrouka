import { ApiError } from '../api/errors.ts';
import type { City, RequestOptions } from '../api/client.ts';

// Only public preview reads compete for these slots. Foreground requests bypass
// the queue entirely, so scrolling a long list cannot queue them behind every row.
export function previewQueue(limit = 2) {
  let running = 0;
  const waiting = new Set<() => void>();
  return function enqueue<T>(load: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    return new Promise((resolve, reject) => {
      function cancel() {
        waiting.delete(start);
        reject(new ApiError('cancelled', 'Запрос отменён.'));
      }
      function start() {
        waiting.delete(start);
        signal?.removeEventListener('abort', cancel);
        running++;
        void Promise.resolve().then(load).then(resolve, reject).finally(() => {
          running--;
          waiting.values().next().value?.();
        });
      }
      if (signal?.aborted) return cancel();
      if (running < limit) return start();
      waiting.add(start);
      signal?.addEventListener('abort', cancel, { once: true });
    });
  };
}

export const loadPreview = previewQueue();

export function transientRead(error: unknown): error is ApiError {
  return error instanceof ApiError && (error.kind === 'timeout' || error.kind === 'network')
    && (error.status === undefined || (error.status >= 200 && error.status < 300));
}

// Matches the bundled Minsk catalog and migration 000010_seed_cities.
// The server remains authoritative when it responds, including an empty list.
export const minsk = { timezone: 'Europe/Minsk', center_lat: 53.9045, center_lon: 27.5615 };

export async function placeCity(slug: string, list: (options: RequestOptions) => Promise<City[]>, signal: AbortSignal) {
  if (slug === 'minsk') return minsk;
  try {
    return (await list({ signal, timeoutMs: 4000 })).find(city => city.slug === slug);
  } catch (error) {
    if (signal.aborted || !transientRead(error)) throw error;
    return undefined;
  }
}

export async function plannerCity(list: (options: RequestOptions) => Promise<City[]>, signal: AbortSignal) {
  try {
    const cities = await list({ signal, timeoutMs: 4000 });
    const city = cities.find(c => c.slug === 'minsk');
    if (!city) throw new Error('Минск отсутствует в каталоге.');
    return city;
  } catch (error) {
    if (signal.aborted || !transientRead(error)) throw error;
    return minsk;
  }
}

// One instance per planner screen. Only a successful server response stays
// fresh. A fallback or error is consumed once, so the next attempt can recover.
export function createPlannerCityLoader(list: (options: RequestOptions) => Promise<City[]>) {
  type Result = {city: City | typeof minsk} | {error: unknown};
  type Load = {controller: AbortController; result: Promise<Result>; expires: number};
  let current: Load | undefined;

  function start(): Load {
    const controller = new AbortController();
    const load: Load = {
      controller,
      expires: Date.now() + 5 * 60_000,
      result: plannerCity(list, controller.signal).then(city => ({city}), error => ({error})),
    };
    current = load;
    return load;
  }

  return {
    preload() { current ??= start(); },
    async get(signal: AbortSignal) {
      const cancelled = () => new ApiError('cancelled', 'Расчёт отменён.');
      if (signal.aborted) throw cancelled();
      const load = current && current.expires > Date.now() ? current : start();
      const result = await load.result;
      if (signal.aborted || load.controller.signal.aborted) throw cancelled();
      if (current === load && ('error' in result || result.city === minsk)) current = undefined;
      if ('error' in result) throw result.error;
      return result.city;
    },
    dispose() {
      current?.controller.abort();
      current = undefined;
    },
  };
}
