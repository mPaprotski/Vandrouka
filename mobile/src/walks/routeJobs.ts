import { routeMark } from './resultScreen.ts';
import { transientRead } from '../places/catalogReads.ts';
import { ApiError } from '../api/errors.ts';
import type { createWalkApi } from './api.ts';
import { validateWalkInput } from './session.ts';
import type { WalkInput, WalkResult } from './types.ts';

export type Calculation = {request: WalkInput; result: WalkResult};
export type PendingRoute = {
  id: string; request: WalkInput; started: number; nextPoll: number;
};
type State = {calculation: Calculation | null; pending: PendingRoute | null};
type Service = Pick<ReturnType<typeof createWalkApi>, 'startJob' | 'pollJob'>;
type Storage = {read(): Promise<State | undefined>; write(value: State): Promise<void>};
const waitLimit = 180_000;
// The server's five-minute result TTL starts at completion, not submission.
const recoveryLimit = 30 * 60_000;
const cancelled = () => new ApiError('cancelled','Расчёт отменён.');
const expired = () => new ApiError('http','Срок хранения расчёта истёк. Постройте маршрут заново.',{status:404});

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve,reject) => {
    const abort = () => { clearTimeout(timer); reject(cancelled()); };
    const timer = setTimeout(() => { signal.removeEventListener('abort',abort); resolve(); },ms);
    if (signal.aborted) abort();
    else signal.addEventListener('abort',abort,{once:true});
  });
}

// One instance per account and API origin. A new calculation supersedes any
// older request, even if its network response arrives after cancellation.
export function createRouteJobs(service: Service, storage: Storage, sleep = pause, newKey?: () => Promise<string>) {
  let state: State = {calculation:null,pending:null};
  let revision = 0;
  const listeners = new Set<()=>void>();
  function publish(value: State) {
    state = value;
    listeners.forEach(listener=>listener());
  }
  async function persist(value: State) {
    try { await storage.write(value); }
    catch { throw Error('Не удалось сохранить расчёт. Проверьте свободное место на телефоне.'); }
  }
  function save(value: State) {
    publish(value);
    return persist(value);
  }
  async function restore() {
    const version = revision;
    const stored = await storage.read();
    if (!stored || version!==revision) return;
    const job = stored.pending;
    if (job) {
      try {
        validateWalkInput(job.request);
        if (typeof job.id!=='string' || !/^[a-f0-9]{48}$/.test(job.id) ||
            !Number.isSafeInteger(job.started) || !Number.isSafeInteger(job.nextPoll) ||
            job.started>Date.now() || Date.now()-job.started>=recoveryLimit) throw expired();
      } catch {
        await save({...stored,pending:null});
        return;
      }
    }
    publish(stored);
  }
  function discard() {
    revision++;
    return save({...state,pending:null});
  }
  async function run(input: WalkInput | null, signal: AbortSignal, onComplete?: (value: Calculation) => void): Promise<Calculation> {
    if (signal.aborted) throw cancelled();
    const version = ++revision;
    const check = () => { if (version!==revision || signal.aborted) throw cancelled(); };
    let job = state.pending;
    if (input) {
      // Keep the previous recovery point until the server accepts its replacement.
      // A native transport replay must retain this key. A new calculation gets a fresh one.
      const key = await newKey?.();
      check();
      routeMark('post');
      const started = await service.startJob(input,{signal,timeoutMs:30000},key);
      routeMark('accepted');
      check();
      const now = Date.now();
      job = {request:input,id:started.id,started:now,nextPoll:now+(started.retryAfterMs??0)};
      await save({...state,pending:job});
    }
    if (!job) throw expired();
    const deadline = Math.min(Date.now()+waitLimit, job.started+recoveryLimit);
    let failures = 0;
    for (;;) {
      check();
      const now = Date.now();
      if (now-job.started>=recoveryLimit) {
        await discard();
        throw expired();
      }
      if (now>=deadline || job.nextPoll>=deadline) {
        throw new ApiError('timeout','Расчёт ещё не получен. Продолжите позже без повторной отправки.');
      }
      if (job.nextPoll>now) {
        await sleep(job.nextPoll-now,signal);
        continue;
      }
      let delay: number;
      try {
        routeMark('poll');
        const result = await service.pollJob(job.id,{signal,timeoutMs:Math.min(10000,deadline-now)});
        check();
        if (!('pending' in result)) {
          routeMark('decoded');
          const calculation = {request:{...job.request,seed:result.seed},result};
          const finished = {calculation,pending:null};
          // Publishing the new variant can unmount the preview. Finish the
          // durable write first, then update the view and navigation together.
          await persist(finished);
          check();
          routeMark('saved');
          publish(finished);
          onComplete?.(calculation);
          return calculation;
        }
        failures = 0;
        delay = result.retryAfterMs??10000;
      } catch (error) {
        check();
        if (!(error instanceof ApiError)) throw error;
        if (error.status===404) {
          await discard();
          throw expired();
        }
        if (error.status===429) {
          delay = error.retryAfterMs??10000;
        } else if (transientRead(error) && failures < 2) {
          // Retry only the saved GET. Never replay a POST with unknown outcome.
          delay = failures++ === 0 ? 1500 : 3000;
        } else {
          if (error.status && error.status>=400 && error.status<500 && error.status!==408) await discard();
          throw error;
        }
      }
      job = {...job,nextPoll:Date.now()+delay};
      await save({...state,pending:job});
    }
  }
  return {
    restore, run, discard,
    select(calculation: Calculation) {
      revision++;
      return save({calculation,pending:null});
    },
    snapshot:()=>state,
    subscribe(listener:()=>void) { listeners.add(listener); return ()=>{listeners.delete(listener);}; },
  };
}

// Sequence snapshot reads and writes across screen remounts. The old format
// contained just the last completed calculation.
let writes: Promise<void> = Promise.resolve();
export function routeStorage(
  owner: number | null,
  read: (owner:number|null, name:string)=>Promise<State | Calculation | undefined>,
  write: (owner:number|null, name:string, value:State)=>Promise<void>,
): Storage {
  return {
    async read() {
      await writes;
      const saved = await read(owner,'calculation');
      if (!saved) return undefined;
      return 'result' in saved ? {calculation:saved,pending:null} : saved;
    },
    write(value) {
      const next = writes.then(()=>write(owner,'calculation',owner===null ? {...value,calculation:null} : value));
      writes = next.catch(()=>{});
      return next;
    },
  };
}
