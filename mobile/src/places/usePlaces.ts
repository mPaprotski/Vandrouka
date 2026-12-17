import {api} from '../api/client';
import {getApiBaseUrl} from '../config/api';
import {useCachedResource} from '../storage/useCachedResource';
import {initialPlaces,refreshPlaces} from './catalog';
import bundled from './minsk.json';

function load(signal:AbortSignal) {
  return refreshPlaces(signal, timeoutMs=>api.listPlaces('minsk', {}, {signal,timeoutMs}));
}

export function usePlaces() {
  const resource=useCachedResource(null,'places',load);
  const data=resource.data ?? initialPlaces(getApiBaseUrl(),bundled);
  return {...resource,data,offline:resource.state.status==='error' && data!==undefined};
}
