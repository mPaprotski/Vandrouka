import { useSyncExternalStore } from 'react';
import { foregroundLocation } from '../location/foreground';
export function useForegroundLocation(){
 const state=useSyncExternalStore(foregroundLocation.subscribe,foregroundLocation.getSnapshot,foregroundLocation.getSnapshot);
 return {state,locate:()=>foregroundLocation.start(true)};
}
