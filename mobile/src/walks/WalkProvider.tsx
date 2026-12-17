import {useSession} from '../auth/SessionProvider';
import {readSnapshot,writeSnapshot} from '../storage/database';
import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import { initialWalkSchedule, type WalkSchedule } from './schedule';
import type { WalkInput, WalkResult } from './types';

type Draft = WalkSchedule & { minutes: string; budget: string; pace: WalkInput['pace']; categories: string[]; useGPS: boolean; distance: string; stops: string; mode: 'walking'|'cycling' };
type Calculation = { request: WalkInput; result: WalkResult };
type WalkContextValue = {
  draft: Draft;
  setDraft: (draft: Draft) => void;
  calculation: Calculation | null;
  setCalculation: (calculation: Calculation) => void;
};
const WalkContext = createContext<WalkContextValue | null>(null);
export function WalkProvider({ children }: { children: ReactNode }) {
  const {state}=useSession();
  const owner=state.status==='authenticated'?state.user.id:null;
  return <ScopedPlanner key={owner??'guest'} owner={owner}>{children}</ScopedPlanner>;
}
function ScopedPlanner({children,owner}:{children:ReactNode;owner:number|null}){
  const [draft, setDraft] = useState<Draft>(() => ({ ...initialWalkSchedule('Europe/Minsk'), minutes: '90', budget: '', pace: 'normal', categories: [], useGPS: false, distance: '', stops: '', mode: 'walking' }));
  const [calculation, update] = useState<Calculation | null>(null);
  useEffect(()=>{
    if(owner!==null)void readSnapshot<Calculation>(owner,'calculation').then(old=>{if(old)update(current=>current??old);}).catch(()=>{});
  },[owner]);
  const setCalculation=useCallback((value:Calculation)=>{
    update(value);
    if(owner!==null)void writeSnapshot(owner,'calculation',value).catch(()=>{});
  },[owner]);
  return <WalkContext.Provider value={{ draft, setDraft, calculation, setCalculation }}>{children}</WalkContext.Provider>;
}
export function useWalkPlanner() {
  const context = useContext(WalkContext);
  if (!context) throw new Error('WalkProvider is missing');
  return context;
}
