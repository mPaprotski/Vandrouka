import type { ApiRequest, RequestOptions } from '../api/client.ts';
import { ApiError } from '../api/errors.ts';
import { decodeRecalculatedWalk, decodeWalkResult } from './decode.ts';
import { decodeCurrentWalk, decodeDiaryPage, decodeDiaryWalk } from './diaryDecode.ts';
import type { SavedWalk } from './session.ts';
import type { WalkInput, WalkVariant } from './types.ts';
export type { WalkInput, WalkResult } from './types.ts';

export type SavedRoute={key:string;request:WalkInput;variant:WalkVariant;timezone:string;pending?:boolean};
function expectedWalk(id: string) {
  return (value: unknown) => {
    const walk = decodeDiaryWalk(value);
    if (walk.id !== id.toLowerCase()) throw new ApiError('invalid_response', 'Ответ относится к другой прогулке.');
    return walk;
  };
}

export function createWalkApi(request: ApiRequest) {
  function startJob(input: WalkInput, options: RequestOptions, idempotencyKey?: string) {
    return request('/v1/routes/jobs', (value, status, retryAfterMs) => {
      if (status !== 202 || !value || typeof value !== 'object' || !('job_id' in value) ||
          typeof value.job_id !== 'string' || !/^[a-f0-9]{48}$/.test(value.job_id)) {
        throw new ApiError('invalid_response', 'Сервер не создал расчёт.');
      }
      return {id: value.job_id, retryAfterMs};
    }, options, {method: 'POST', body: input, idempotencyKey});
  }

  function pollJob(id: string, options: RequestOptions) {
    if (!/^[a-f0-9]{48}$/.test(id)) throw new ApiError('invalid_request','Некорректный номер расчёта.');
    return request(`/v1/routes/jobs/${id}`, (value, status, retryAfterMs) => {
      if (status === 202 && value && typeof value === 'object' && 'pending' in value && value.pending === true) {
        return {pending: true as const, retryAfterMs};
      }
      if (status !== 200) throw new ApiError('invalid_response','Не удалось прочитать состояние расчёта.');
      return decodeWalkResult(value);
    }, options);
  }

  return {
    saveRoute:(route:SavedRoute,accessToken:string)=>request('/v1/me/saved-routes',()=>undefined,{}, {method:'POST',accessToken,body:route}),
    savedRoutes:(after:string,accessToken:string)=>request('/v1/me/saved-routes?after='+encodeURIComponent(after),value=>{
      if(!Array.isArray(value))throw Error('Некорректный список маршрутов.');
      return value.map((route:SavedRoute)=>{
        if(!/^[a-f0-9]{64}$/.test(route.key)||!route.request?.start)throw Error('Некорректный маршрут.');
        const result=decodeWalkResult({seed:route.request.seed??42,timezone:route.timezone,variants:[route.variant]});
        return {key:route.key,request:route.request,variant:result.variants[0],timezone:result.timezone};
      });
    },{},{accessToken}),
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
    startJob, pollJob,
    recalculate: (input: { request: WalkInput; base_place_ids: number[]; change: { type: 'add' | 'remove'; place_id: number } }, options: RequestOptions = {}) => request('/v1/routes/recalculate', decodeRecalculatedWalk, { timeoutMs: 190000, ...options }, { method: 'POST', body: input }),
  };
}
