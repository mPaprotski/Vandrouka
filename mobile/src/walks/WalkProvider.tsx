import { getRandomBytesAsync } from 'expo-crypto';
import {useSession} from '../auth/SessionProvider';
import {readSnapshot,writeSnapshot} from '../storage/database';
import { createContext, useContext, useState, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { initialWalkSchedule, type WalkSchedule } from './schedule';
import { api } from '../api/client';
import { createRouteJobs, routeStorage, type Calculation, type PendingRoute } from './routeJobs';
import type { WalkInput } from './types';

type Draft = WalkSchedule & { minutes: string; budget: string; pace: WalkInput['pace']; categories: string[]; useGPS: boolean; distance: string; stops: string; mode: 'walking'|'cycling' };

type WalkContextValue = {
  draft: Draft;
  setDraft: (draft: Draft) => void;
  calculation: Calculation | null;
  pendingRoute: PendingRoute | null;
  jobs: ReturnType<typeof createRouteJobs>;
  setCalculation: (calculation: Calculation) => void;
};
const WalkContext = createContext<WalkContextValue | null>(null);
export function WalkProvider({ children }: { children: ReactNode }) {
  const {state}=useSession();
  const owner=state.status==='authenticated'?state.user.id:null;
  // Do not open the guest checkpoint while the account is being restored.
  if (state.status==='loading') return null;
  return <ScopedPlanner key={owner??'guest'} owner={owner}>{children}</ScopedPlanner>;
}
function ScopedPlanner({children,owner}:{children:ReactNode;owner:number|null}){
  const [draft, setDraft] = useState<Draft>(() => ({ ...initialWalkSchedule('Europe/Minsk'), minutes: '90', budget: '', pace: 'normal', categories: [], useGPS: false, distance: '', stops: '', mode: 'walking' }));
  const [jobs] = useState(()=>createRouteJobs(api.walks,routeStorage(owner,readSnapshot,writeSnapshot),undefined,async()=>{
    const bytes=await getRandomBytesAsync(24);
    return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  }));
  const {calculation,pending:pendingRoute} = useSyncExternalStore(jobs.subscribe,jobs.snapshot,jobs.snapshot);
  useEffect(()=>{void jobs.restore().catch(()=>{});},[jobs]);
  const setCalculation = (value:Calculation)=>{void jobs.select(value).catch(()=>{});};
  return <WalkContext.Provider value={{ draft, setDraft, calculation, setCalculation, pendingRoute, jobs }}>{children}</WalkContext.Provider>;
}
export function useWalkPlanner() {
  const context = useContext(WalkContext);
  if (!context) throw new Error('WalkProvider is missing');
  return context;
}
