import * as Location from 'expo-location';
import { AppState } from 'react-native';
import { createLocationTracker } from './tracker';
import { visitFixReady } from '../visits/photo';
import type { PositionFix } from './locate';
import { freshTrackedFix } from './fresh.ts';
export const foregroundLocation=createLocationTracker({
 hasServicesEnabledAsync:Location.hasServicesEnabledAsync,
 getForegroundPermissionsAsync:Location.getForegroundPermissionsAsync,
 requestForegroundPermissionsAsync:Location.requestForegroundPermissionsAsync,
 watch:(callback,onError)=>Location.watchPositionAsync({accuracy:Location.Accuracy.High,timeInterval:2000,distanceInterval:0},callback,onError),
});
export async function locateSharedPhoto(signal:AbortSignal):Promise<PositionFix>{
 if(AppState.currentState!=='active')throw Error('Вернитесь в приложение для определения положения.');
 return freshTrackedFix(foregroundLocation,signal,visitFixReady);
}
