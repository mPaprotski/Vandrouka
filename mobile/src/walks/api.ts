import type { ApiRequest, RequestOptions } from '../api/client.ts';
import { ApiError } from '../api/errors.ts';
import { decodeRecalculatedWalk, decodeWalkResult } from './decode.ts';
import { decodeCurrentWalk, decodeDiaryPage, decodeDiaryWalk } from './diaryDecode.ts';
import type { SavedWalk } from './session.ts';
import type { WalkInput } from './types.ts';
export type { WalkInput, WalkResult } from './types.ts';

function expectedWalk(id: string) {
  return (value: unknown) => {
    const walk = decodeDiaryWalk(value);
    if (walk.id !== id.toLowerCase()) throw new ApiError('invalid_response', 'Ответ относится к другой прогулке.');
    return walk;
  };
}

export function createWalkApi(request: ApiRequest) {
  return {
    start: (walk: SavedWalk, accessToken: string, options: RequestOptions = {}) => {
      const legacy = walk.legacyImport ?? (walk.serverRevision === undefined ? walk : undefined);
      return request('/v1/me/walks', expectedWalk(walk.id), options, {
        method: 'POST', accessToken, body: {
          id: walk.id, request: walk.request, variant: walk.variant, started_at: new Date(walk.startedAt).toISOString(),
          ...(legacy ? { import: {
            status: legacy.status, paused_at: legacy.pausedAt === null ? null : new Date(legacy.pausedAt).toISOString(),
            paused_ms: legacy.pausedMs, finished_at: legacy.finishedAt === null ? null : new Date(legacy.finishedAt).toISOString(), visits: legacy.visits,
          } } : {}),
        },
      });
    },
    current: (accessToken: string, options: RequestOptions = {}) => request('/v1/me/walks/current', decodeCurrentWalk, options, { accessToken }),
    get: (id: string, accessToken: string, options: RequestOptions = {}) => request(`/v1/me/walks/${encodeURIComponent(id)}`, expectedWalk(id), options, { accessToken }),
    list: (accessToken: string, cursor?: string, options: RequestOptions = {}) => request(`/v1/me/walks${cursor ? '?cursor=' + encodeURIComponent(cursor) : ''}`, decodeDiaryPage, options, { accessToken }),
    action: (id: string, action: { id: string; kind: 'pause' | 'resume' | 'finish'; observed_at: string; revision: number }, accessToken: string, options: RequestOptions = {}) => request(`/v1/me/walks/${encodeURIComponent(id)}/actions`, expectedWalk(id), options, { method: 'POST', accessToken, body: action }),
    attachVisit: (id: string, visitId: number, accessToken: string) => request(`/v1/me/walks/${encodeURIComponent(id)}/visits`, expectedWalk(id), {}, { method: 'POST', accessToken, body: { visit_id: visitId } }),
    generate: (input: WalkInput, options: RequestOptions = {}) => request('/v1/routes/generate', decodeWalkResult, { timeoutMs: 190000, ...options }, { method: 'POST', body: input }),
    recalculate: (input: { request: WalkInput; base_place_ids: number[]; change: { type: 'add' | 'remove'; place_id: number } }, options: RequestOptions = {}) => request('/v1/routes/recalculate', decodeRecalculatedWalk, { timeoutMs: 190000, ...options }, { method: 'POST', body: input }),
  };
}
