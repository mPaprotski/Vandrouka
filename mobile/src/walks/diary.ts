import * as Crypto from 'expo-crypto';
import { api } from '../api/client';
import { ApiError } from '../api/errors';
import type { SessionController } from '../auth/session';
import { getApiBaseUrl } from '../config/api';
import { localDiaryWalk } from './diaryDecode';
import type { SavedWalk } from './session';
import { walkStorage } from './storage';

type Store = ReturnType<typeof walkStorage>;
type Scope = { signal: AbortSignal; check(): void };
type Flight = { abort: AbortController; session: SessionController; promise: Promise<SavedWalk | null> };
const flights = new WeakMap<Store, Flight>();
const cancelled = () => new ApiError('cancelled', 'Синхронизация прогулки отменена.');

function startFlight(store: Store, owner: number, session: SessionController, work: (scope: Scope) => Promise<SavedWalk | null>) {
  const abort = new AbortController(), origin = getApiBaseUrl();
  const check = () => {
    const state = session.getSnapshot();
    if (abort.signal.aborted || store.isClosed() || getApiBaseUrl() !== origin ||
      state.status !== 'authenticated' || state.user.id !== owner) throw cancelled();
  };
  const unsubscribe = session.subscribe(() => {
    const state = session.getSnapshot();
    if (state.status === 'loading' || state.status === 'guest' || (state.status === 'authenticated' && state.user.id !== owner)) abort.abort();
  });
  const unwatch = store.subscribe(() => { if (store.isClosed()) abort.abort(); });
  const promise = Promise.resolve().then(() => { check(); return work({ signal: abort.signal, check }); }).finally(() => {
    unsubscribe(); unwatch();
    if (flights.get(store)?.promise === promise) flights.delete(store);
  });
  flights.set(store, { abort, session, promise });
  return promise;
}

export function cancelWalkSync(owner: number) {
  flights.get(walkStorage(owner))?.abort.abort();
}

export function syncWalk(owner: number, session: SessionController): Promise<SavedWalk | null> {
  const store = walkStorage(owner), existing = flights.get(store);
  if (existing) {
    if (existing.session === session && !existing.abort.signal.aborted) return existing.promise;
    existing.abort.abort();
    return existing.promise.catch(() => null).then(() => syncWalk(owner, session));
  }
  const origin = getApiBaseUrl();
  return startFlight(store, owner, session, async scope => {
    const call = async <T,>(operation: (token: string) => Promise<T>) => {
      scope.check();
      const result = await session.withAccess(operation, owner);
      scope.check();
      return result;
    };
    let local = await store.read();
    if (!local) {
      const remote = await call(token => api.walks.current(token, { signal: scope.signal }));
      scope.check();
      return store.reconcile(null, remote ? localDiaryWalk(remote, origin, owner) : null);
    }
    const remote = local.serverRevision === undefined || local.serverRevision === 0
      ? await call(token => api.walks.start(local!, token, { signal: scope.signal }))
      : await call(token => api.walks.get(local!.id, token, { signal: scope.signal }));
    scope.check();
    local = await store.reconcile(local, localDiaryWalk(remote, origin, owner));
    // Checkpoint each acknowledged action before sending the next one. Local
    // actions can be appended while a request is in flight, keeping their versions.
    while (local?.pendingActions?.length) {
      const action = local.pendingActions[0], snapshot = local;
      const result = await call(token => api.walks.action(snapshot.id, action, token, { signal: scope.signal }));
      scope.check();
      if (result.revision <= action.revision) throw new ApiError('invalid_response', 'Сервер не подтвердил сохранение действия прогулки.');
      local = await store.reconcile(snapshot, localDiaryWalk(result, origin, owner), action.id);
    }
    if (local?.status === 'finished') {
      const snapshot = local;
      const current = await call(token => api.walks.current(token, { signal: scope.signal }));
      scope.check();
      local = await store.reconcile(snapshot, current ? localDiaryWalk(current, origin, owner) : null);
    }
    return local;
  });
}

export async function queueWalkAction(owner: number, id: string, kind: 'pause' | 'resume' | 'finish') {
  return walkStorage(owner).enqueue(id, { id: Crypto.randomUUID(), kind, observed_at: new Date().toISOString() });
}

// Replacement is explicit and waits for the prior sender to stop. A local write
// during the server read causes a conflict instead of discarding that write.
export function acceptServerWalk(owner: number, session: SessionController) {
  const store = walkStorage(owner), previous = flights.get(store);
  previous?.abort.abort();
  const origin = getApiBaseUrl();
  // Reserve the shared slot immediately so an automatic retry joins this read.
  return startFlight(store, owner, session, async scope => {
    if (previous) await previous.promise.catch(() => {});
    scope.check();
    const snapshot = await store.read();
    scope.check();
    const current = await session.withAccess(token => api.walks.current(token, { signal: scope.signal }), owner);
    scope.check();
    const remote = current ?? (snapshot ? await session.withAccess(token => api.walks.get(snapshot.id, token, { signal: scope.signal }), owner) : null);
    scope.check();
    return store.replace(snapshot, remote ? localDiaryWalk(remote, origin, owner) : null);
  });
}
