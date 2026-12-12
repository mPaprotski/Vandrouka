import * as Location from 'expo-location';
import { AppState } from 'react-native';
import { createLocationTracker } from './tracker';
import { visitFixReady } from '../visits/photo';
import type { PositionFix } from './locate';
export const foregroundLocation=createLocationTracker({
 hasServicesEnabledAsync:Location.hasServicesEnabledAsync,
 getForegroundPermissionsAsync:Location.getForegroundPermissionsAsync,
 requestForegroundPermissionsAsync:Location.requestForegroundPermissionsAsync,
 watch:(callback,onError)=>Location.watchPositionAsync({accuracy:Location.Accuracy.High,timeInterval:2000,distanceInterval:2},callback,onError),
});
export async function locateSharedPhoto(signal:AbortSignal):Promise<PositionFix>{
 if(AppState.currentState!=='active')throw Error('Вернитесь в приложение для определения положения.');
 await foregroundLocation.start(true);
 return new Promise((resolve,reject)=>{
  let done=false;let unsubscribe=()=>{};
  const finish=(error?:Error,fix?:PositionFix)=>{if(done)return;done=true;clearTimeout(timer);unsubscribe();signal.removeEventListener('abort',abort);if(error)reject(error);else resolve(fix!);};
  const abort=()=>finish(Error('Определение положения отменено.'));
  const timer=setTimeout(()=>finish(Error('Нужна свежая геопозиция с точностью до 30 м. Попробуйте на открытом месте.')),30000);
  const check=()=>{const state=foregroundLocation.getSnapshot();if(state.status==='success'&&visitFixReady(state.fix))finish(undefined,state.fix);else if(state.status==='error')finish(Error(state.message));};
  unsubscribe=foregroundLocation.subscribe(check);signal.addEventListener('abort',abort);if(signal.aborted)abort();else check();
 });
}
