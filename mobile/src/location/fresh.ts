import type { PositionFix } from './locate.ts';
import type { TrackingState } from './tracker.ts';
type Tracker={getSnapshot():TrackingState;subscribe(listener:()=>void):()=>void;start(request?:boolean):Promise<void>;stop():void};
/** Refresh a stale shared watch without making photo cancellation stop the map watcher. */
export function freshTrackedFix(tracker:Tracker,signal:AbortSignal,accept:(fix:PositionFix)=>boolean,timeoutMs=30000):Promise<PositionFix>{
 return new Promise((resolve,reject)=>{
  let done=false;let unsubscribe=()=>{};
  const finish=(error?:Error,fix?:PositionFix)=>{if(done)return;done=true;clearTimeout(timer);unsubscribe();signal.removeEventListener('abort',abort);if(error)reject(error);else resolve(fix!);};
  const abort=()=>finish(Error('Определение положения отменено.'));
  const timer=setTimeout(()=>finish(Error('Нужна свежая геопозиция с точностью до 30 м. Попробуйте на открытом месте.')),timeoutMs);
  const check=()=>{const state=tracker.getSnapshot();if(state.status==='success'&&accept(state.fix))finish(undefined,state.fix);else if(state.status==='error')finish(Error(state.message));};
  signal.addEventListener('abort',abort);
  if(signal.aborted){abort();return;}
  const state=tracker.getSnapshot();
  if(state.status==='success'&&accept(state.fix)){finish(undefined,state.fix);return;}
  // Native providers can stop producing events while the phone is stationary.
  // Restart before waiting so a stale subscription cannot block the next photo.
  tracker.stop();unsubscribe=tracker.subscribe(check);
  void tracker.start(true).then(check,error=>finish(error instanceof Error?error:Error('Не удалось определить положение.')));
 });
}
