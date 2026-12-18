import { ApiError } from '../api/errors.ts';
import { decodeSavedWalk, type SavedWalk } from './session.ts';

export type DiaryStop = {
  place_id: number; completed: boolean; visit_id: number | null;
  captured_at?: string; confirmed_at: string | null; photo_id: string | null;
};
export type DiaryWalk = {
  id: string; request: SavedWalk['request']; variant: SavedWalk['variant']; timezone: string;
  status: SavedWalk['status']; started_at: string; paused_at: string | null;
  paused_ms: number; finished_at: string | null; revision: number; stops: DiaryStop[];
};
export type WalkSummary = {
  id: string; city: string; timezone: string; travel_mode: 'walking' | 'cycling';
  started_at: string; finished_at: string; elapsed_ms: number;
  completed: number; stops_count: number; distance_m: number;
};
export type DiaryPage = { walks: WalkSummary[]; next_cursor: string | null };
function invalid(): never { throw new ApiError('invalid_response', 'Не удалось прочитать дневник прогулок.'); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}
function integer(value: unknown, minimum = 0): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum ? value : invalid();
}
function date(value: unknown): string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value)) ? value : invalid();
}
function id(value: unknown): string {
  return typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value) ? value : invalid();
}
export function localDiaryWalk(walk: DiaryWalk, origin: string, owner: number): SavedWalk {
  return decodeSavedWalk(JSON.stringify({
    version: 1, revision: 1, id: walk.id, origin, owner,
    request: walk.request, variant: walk.variant, timezone: walk.timezone, status: walk.status,
    startedAt: Date.parse(walk.started_at), pausedAt: walk.paused_at === null ? null : Date.parse(walk.paused_at),
    pausedMs: walk.paused_ms, finishedAt: walk.finished_at === null ? null : Date.parse(walk.finished_at),
    // Hidden visits retain a completion flag without exposing the original visit ID.
    visits: Object.fromEntries(walk.stops.filter(s => s.completed).map(s => [s.place_id, s.visit_id ?? 1])),
    serverRevision: walk.revision, pendingActions: [],
  }), origin, owner);
}
export function decodeDiaryWalk(value: unknown): DiaryWalk {
  const v = record(value);
  if (!Array.isArray(v.stops) || v.stops.length < 1 || v.stops.length > 100) return invalid();
  const stops = v.stops.map(value => {
    const s = record(value);
    if (typeof s.completed !== 'boolean') return invalid();
    return { place_id: integer(s.place_id, 1), completed: s.completed,
      visit_id: s.visit_id === null ? null : integer(s.visit_id, 1),
      ...(s.captured_at === undefined ? {} : { captured_at: date(s.captured_at) }),
      confirmed_at: s.confirmed_at === null ? null : date(s.confirmed_at),
      photo_id: s.photo_id === null ? null : id(s.photo_id) };
  });
  const walk = { ...v, id: id(v.id), started_at: date(v.started_at),
    paused_at: v.paused_at === null ? null : date(v.paused_at),
    finished_at: v.finished_at === null ? null : date(v.finished_at),
    paused_ms: integer(v.paused_ms), revision: integer(v.revision, 1), stops } as DiaryWalk;
  const local = localDiaryWalk(walk, '', 1);
  if (stops.length !== local.variant.stops.length || new Set(stops.map(s => s.place_id)).size !== stops.length ||
    stops.some(s => !local.variant.stops.some(p => p.place_id === s.place_id) ||
      (!s.completed && (s.visit_id !== null || s.confirmed_at !== null || s.photo_id !== null)) ||
      (s.visit_id === null && (s.captured_at !== undefined || s.confirmed_at !== null || s.photo_id !== null)) ||
      (s.visit_id !== null && s.confirmed_at === null))) return invalid();
  return walk;
}
export function decodeCurrentWalk(value: unknown): DiaryWalk | null {
  const v = record(value);
  return v.walk === null ? null : decodeDiaryWalk(v.walk);
}
export function decodeDiaryPage(value: unknown): DiaryPage {
  const page = record(value);
  if (!Array.isArray(page.walks) || page.walks.length > 20) return invalid();
  const seen = new Set<string>();
  const walks = page.walks.map((value): WalkSummary => {
    const v = record(value), walkId = id(v.id), mode = v.travel_mode;
    if (seen.has(walkId) || typeof v.city !== 'string' || !v.city.trim() || typeof v.timezone !== 'string' ||
      (mode !== 'walking' && mode !== 'cycling') || typeof v.distance_m !== 'number' || !Number.isFinite(v.distance_m) || v.distance_m < 0) return invalid();
    seen.add(walkId);
    try { new Intl.DateTimeFormat('ru-RU', { timeZone: v.timezone }).format(0); } catch { return invalid(); }
    const completed = integer(v.completed), count = integer(v.stops_count, 1);
    const started = date(v.started_at), finished = date(v.finished_at);
    if (count > 100 || completed > count || Date.parse(finished) < Date.parse(started)) return invalid();
    return { id: walkId, city: v.city, timezone: v.timezone, travel_mode: mode,
      started_at: started, finished_at: finished, elapsed_ms: integer(v.elapsed_ms),
      completed, stops_count: count, distance_m: v.distance_m };
  });
  if (page.next_cursor !== null && (typeof page.next_cursor !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(page.next_cursor) || walks.length === 0)) return invalid();
  return { walks, next_cursor: page.next_cursor as string | null };
}
