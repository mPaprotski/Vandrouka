import { ApiError } from '../api/errors.ts';
import { decodeWalkResult } from './decode.ts';
import type { VisitOutcome } from '../api/client.ts';
import type { WalkInput, WalkVariant } from './types.ts';

export type WalkAction = { id: string; kind: 'pause' | 'resume' | 'finish'; observed_at: string; revision: number };
export type SavedWalk = {
  serverRevision?: number; pendingActions?: WalkAction[]; legacyImport?: LegacyWalkImport;
  version: 1; revision: number; id: string; origin: string; owner: number;
  request: WalkInput; variant: WalkVariant; timezone: string;
  status: 'active' | 'paused' | 'finished'; startedAt: number; pausedAt: number | null;
  pausedMs: number; finishedAt: number | null; visits: Record<string, number>;
};
export type LegacyWalkImport = Pick<SavedWalk, 'status' | 'pausedAt' | 'pausedMs' | 'finishedAt' | 'visits'>;
export function walkNeedsSync(walk: SavedWalk | null): boolean {
  return !!walk && (walk.serverRevision === undefined || walk.serverRevision === 0 || !!walk.pendingActions?.length);
}
export type WalkFiles = { read(slot: number): Promise<string | null>; write(slot: number, data: string): Promise<void> };

export function validateWalkInput(req: WalkInput) {
  if (!req || typeof req.city !== 'string' || !req.start || !Number.isFinite(req.start.lat) || Math.abs(req.start.lat) > 90 ||
    !Number.isFinite(req.start.lon) || Math.abs(req.start.lon) > 180 || !Number.isFinite(Date.parse(req.start_at)) ||
    !Number.isSafeInteger(req.budget_minutes) || req.budget_minutes < 1 || req.budget_minutes>1440 || !Array.isArray(req.categories) ||
    req.categories.some(c=>typeof c!=='string') || !['slow','normal','fast'].includes(req.pace) ||
    (req.travel_mode!==undefined && !['walking','cycling'].includes(req.travel_mode)) ||
    (req.max_stops!==undefined && (!Number.isSafeInteger(req.max_stops)||req.max_stops<1||req.max_stops>100)) ||
    (req.max_distance_m!==undefined && (!Number.isFinite(req.max_distance_m)||req.max_distance_m<=0||req.max_distance_m>1000000))) throw Error('Повреждены параметры прогулки.');
}

export function decodeSavedWalk(raw: string, origin: string, owner: number): SavedWalk {
  const value = JSON.parse(raw) as SavedWalk;
  if (value?.version !== 1 || value.origin !== origin || value.owner !== owner ||
    typeof value.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(value.id) || !Number.isSafeInteger(value.revision) || value.revision < 1 ||
    !['active','paused','finished'].includes(value.status) || !Number.isFinite(value.startedAt) || value.startedAt < 0 ||
    !Number.isFinite(value.pausedMs) || value.pausedMs < 0 ||
    (value.status === 'paused' ? !Number.isFinite(value.pausedAt) : value.pausedAt !== null) ||
    (value.status === 'finished' ? !Number.isFinite(value.finishedAt) : value.finishedAt !== null)) throw Error('Повреждена сохранённая прогулка.');
  if (value.serverRevision !== undefined && (!Number.isSafeInteger(value.serverRevision) || value.serverRevision < 0)) throw Error('Повреждена версия прогулки.');
  let pendingActions: WalkAction[] | undefined;
  if (value.pendingActions !== undefined) {
    if (!Array.isArray(value.pendingActions) || value.pendingActions.length > 1000) throw Error('Повреждены сохранённые действия прогулки.');
    const seen = new Set<string>();
    pendingActions = value.pendingActions.map((action, index) => {
      const revision = action?.revision ?? (value.serverRevision || 1) + index;
      if (!action || typeof action.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(action.id) ||
        seen.has(action.id) || !['pause','resume','finish'].includes(action.kind) || !Number.isFinite(Date.parse(action.observed_at)) ||
        !Number.isSafeInteger(revision) || revision < 1) throw Error('Повреждены сохранённые действия прогулки.');
      seen.add(action.id);
      return { id: action.id, kind: action.kind, observed_at: action.observed_at, revision };
    });
  }
  let legacyImport: LegacyWalkImport | undefined;
  if (value.legacyImport !== undefined) {
    const legacy = value.legacyImport;
    if (!legacy || typeof legacy !== 'object' || Array.isArray(legacy)) throw Error('Повреждена исходная прогулка.');
    const original = decodeSavedWalk(JSON.stringify({ ...value, status: legacy.status, pausedAt: legacy.pausedAt,
      pausedMs: legacy.pausedMs, finishedAt: legacy.finishedAt, visits: legacy.visits,
      legacyImport: undefined, serverRevision: undefined, pendingActions: [] }), origin, owner);
    legacyImport = { status: original.status, pausedAt: original.pausedAt, pausedMs: original.pausedMs,
      finishedAt: original.finishedAt, visits: original.visits };
  }
  const req = value.request;
  validateWalkInput(req);
  const decoded = decodeWalkResult({ seed: req.seed ?? 42, timezone: value.timezone, variants: [value.variant] });
  if (!value.visits || typeof value.visits !== 'object' || Array.isArray(value.visits) ||
    Object.entries(value.visits).some(([id, visit]) => !decoded.variants[0].stops.some(s => String(s.place_id) === id) || !Number.isSafeInteger(visit) || visit < 1)) throw Error('Повреждён прогресс прогулки.');
  return { ...value, pendingActions, legacyImport, variant: decoded.variants[0] };
}

export function createWalkStore(origin: string, owner: number, files: WalkFiles) {
  let queue = Promise.resolve<unknown>(undefined);
  let closed = false;
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach(listener => listener());
  const cancelled = () => new ApiError('cancelled', 'Синхронизация прогулки отменена.');
  const conflict = () => new ApiError('http', 'Локальная прогулка изменилась. Повторите загрузку перед заменой.', { status: 409, code: 'walk_conflict' });
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const result = queue.catch(() => {}).then(() => { if (closed) throw Error('Хранилище прогулки закрыто.'); return work(); }); queue = result; return result;
  }
  async function read(): Promise<SavedWalk | null> {
    const entries = await Promise.all([files.read(0), files.read(1)]);
    const valid: SavedWalk[] = [];
    for (const raw of entries) {
      if (raw !== null) { try { valid.push(decodeSavedWalk(raw, origin, owner)); } catch { /* The other journal slot may hold the last committed record. */ } }
    }
    if (!valid.length && entries.some(raw => raw !== null)) throw Error('Не удалось восстановить прогулку. Повторите чтение хранилища.');
    return valid.sort((a,b) => b.revision - a.revision)[0] ?? null;
  }
  async function write(value: SavedWalk) {
    // Alternate slots. A partial new write leaves the previous complete revision intact.
    const data = JSON.stringify(value);
    decodeSavedWalk(data, origin, owner);
    await files.write(value.revision % 2, data);
    changed();
    return value;
  }
  async function update(id: string, operation: (walk: SavedWalk) => SavedWalk): Promise<SavedWalk> {
    const old = await read();
    if (!old || old.id !== id) throw Error('Эта прогулка больше не активна.');
    return write({ ...operation(old), revision: old.revision + 1 });
  }
  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    isClosed: () => closed,
    reconcile: (expected: SavedWalk | null, remote: SavedWalk | null, acknowledged?: string) => serial(async () => {
      const old = await read();
      if ((old?.id ?? null) !== (expected?.id ?? null) || (old?.serverRevision !== expected?.serverRevision && !(expected?.serverRevision === undefined && old?.serverRevision === 0 && old.legacyImport))) throw cancelled();
      if (!remote) return old;
      let pending = old?.pendingActions ?? [];
      if (acknowledged) {
        if (pending[0]?.id !== acknowledged) throw cancelled();
        pending = pending.slice(1);
      }
      if (old && remote.id !== old.id && (old.status !== 'finished' || walkNeedsSync(old))) throw conflict();
      const next = old && pending.length ? { ...remote, status: old.status, pausedAt: old.pausedAt,
        pausedMs: old.pausedMs, finishedAt: old.finishedAt, pendingActions: pending } : remote;
      if (old && JSON.stringify({ ...old, revision: 0 }) === JSON.stringify({ ...next, revision: 0 })) return old;
      return write({ ...next, revision: (old?.revision ?? 0) + 1 });
    }),
    replace: (expected: SavedWalk | null, remote: SavedWalk | null) => serial(async () => {
      const old = await read();
      if ((old?.id ?? null) !== (expected?.id ?? null) || old?.revision !== expected?.revision) throw conflict();
      if (!remote) return old;
      return write({ ...remote, revision: (old?.revision ?? 0) + 1 });
    }),
    enqueue: (id: string, action: Omit<WalkAction, 'revision'>) => serial(() => update(id, walk => {
      const pending = walk.pendingActions ?? [];
      if (pending.length >= 1000) throw Error('Сначала синхронизируйте сохранённые действия.');
      const last = pending[pending.length - 1];
      const now = Date.parse(action.observed_at);
      const previous = last ? Date.parse(last.observed_at) : (walk.pausedAt ?? walk.startedAt);
      if (!Number.isFinite(now) || now < previous) throw Error('Проверьте время на телефоне перед сохранением действия.');
      let next = { ...walk };
      if (action.kind === 'pause' && walk.status === 'active') next = { ...walk, status: 'paused', pausedAt: now };
      else if (action.kind === 'resume' && walk.status === 'paused') next = { ...walk, status: 'active', pausedAt: null, pausedMs: walk.pausedMs + Math.max(0, now - walk.pausedAt!) };
      else if (action.kind === 'finish' && walk.status !== 'finished') next = { ...walk, status: 'finished', finishedAt: now, pausedAt: null,
        pausedMs: walk.pausedMs + (walk.pausedAt === null ? 0 : Math.max(0, now - walk.pausedAt)) };
      else throw Error('Состояние прогулки изменилось. Обновите экран.');
      if (walk.serverRevision === undefined) {
        next.legacyImport = { status: walk.status, pausedAt: walk.pausedAt, pausedMs: walk.pausedMs,
          finishedAt: walk.finishedAt, visits: walk.visits };
        next.serverRevision = 0;
      }
      const revision = last ? last.revision + 1 : (walk.serverRevision || 1);
      return { ...next, pendingActions: [...pending, { ...action, revision }] };
    })),
    close: async () => { closed = true; changed(); await queue.catch(() => {}); listeners.clear(); },
    read: () => serial(read),
    start: (id: string, request: WalkInput, variant: WalkVariant, timezone: string, now: number) => serial(async () => {
      const old = await read();
      if (old && (old.status !== 'finished' || old.serverRevision === 0 || old.pendingActions?.length)) throw Error('Сначала завершите текущую прогулку.');
      return write({ version: 1, revision: (old?.revision ?? 0) + 1, id, origin, owner, request, variant, timezone,
        serverRevision: 0, pendingActions: [], status: 'active', startedAt: now, pausedAt: null, pausedMs: 0, finishedAt: null, visits: {} });
    }),
    pause: (id: string, now: number) => serial(() => update(id, walk => walk.status === 'active' ? { ...walk, status: 'paused', pausedAt: now } : walk)),
    resume: (id: string, now: number) => serial(() => update(id, walk => walk.status === 'paused' ? { ...walk, status: 'active', pausedAt: null, pausedMs: walk.pausedMs + Math.max(0, now - walk.pausedAt!) } : walk)),
    finish: (id: string, now: number) => serial(() => update(id, walk => walk.status === 'finished' ? walk : { ...walk, status: 'finished', finishedAt: now,
      pausedMs: walk.pausedMs + (walk.pausedAt === null ? 0 : Math.max(0, now - walk.pausedAt)), pausedAt: null })),
    confirm: (id: string, outcome: VisitOutcome) => serial(async () => {
      const old = await read();
      // A replay for a completed older walk must never modify its replacement.
      if (!old || old.id !== id || outcome.visit.status !== 'confirmed' || !old.variant.stops.some(s => s.place_id === outcome.visit.place_id)) return;
      if (old.visits[String(outcome.visit.place_id)] !== undefined) return;
      await write({ ...old, revision: old.revision + 1, visits: { ...old.visits, [outcome.visit.place_id]: outcome.visit.id } });
    }),
  };
}

export function elapsedWalk(walk: SavedWalk, now: number): number {
  return Math.max(0, (walk.finishedAt ?? walk.pausedAt ?? now) - walk.startedAt - walk.pausedMs);
}
