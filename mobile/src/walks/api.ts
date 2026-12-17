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
  const jobState = (value: unknown): { job_id: string } | { pending: true } | ReturnType<typeof decodeWalkResult> => {
    if (value && typeof value === 'object') {
      if ('job_id' in value && typeof value.job_id === 'string' && /^[a-f0-9]{48}$/.test(value.job_id)) return { job_id: value.job_id };
      if ('pending' in value && value.pending === true) return { pending: true };
    }
    return decodeWalkResult(value);
  };
  async function generate(input: WalkInput, options: RequestOptions = {}) {
    const started = await request('/v1/routes/jobs', jobState, options, { method: 'POST', body: input });
    if (!('job_id' in started)) throw new ApiError('invalid_response', 'Сервер не создал расчёт.');
    for (;;) {
      await new Promise<void>((resolve, reject) => {
        const signal = options.signal;
        const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(new ApiError('cancelled', 'Расчёт отменён.')); };
        const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, 10000);
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) abort();
      });
      try {
        const result = await request(`/v1/routes/jobs/${started.job_id}`, jobState, options);
        if ('pending' in result) continue;
        if ('job_id' in result) throw new ApiError('invalid_response', 'Некорректный результат расчёта.');
        return result;
      } catch (error) {
        if (error instanceof ApiError && error.status === 429) continue;
        throw error;
      }
    }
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
    generate,
    recalculate: (input: { request: WalkInput; base_place_ids: number[]; change: { type: 'add' | 'remove'; place_id: number } }, options: RequestOptions = {}) => request('/v1/routes/recalculate', decodeRecalculatedWalk, { timeoutMs: 190000, ...options }, { method: 'POST', body: input }),
  };
}
