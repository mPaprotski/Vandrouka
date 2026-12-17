import {ApiError} from '../api/errors.ts';
import type {Place} from '../api/client.ts';

export function initialPlaces(origin:string, bundled:Place[]) {
  return origin === 'https://vandrouka-api.onrender.com' ? bundled : undefined;
}

export async function refreshPlaces(signal:AbortSignal, request:(timeoutMs:number)=>Promise<Place[]>) {
  try {
    return await request(15000);
  } catch(error) {
    if (signal.aborted || !(error instanceof ApiError) ||
        !(error.kind==='timeout' || error.kind==='network' || [502,503,504].includes(error.status??0))) throw error;
    // A sleeping backend may take longer than the first request to start.
    return request(45000);
  }
}
