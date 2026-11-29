import { useEffect } from 'react';
import { AppState } from 'react-native';
import { ApiError } from '../api/errors';
import { useSession } from '../auth/SessionProvider';
import type { SessionController } from '../auth/session';
import { cancelWalkSync, syncWalk } from './diary';
import { walkNeedsSync } from './session';
import { walkStorage } from './storage';

export function WalkSync() {
  const { state, controller } = useSession();
  return state.status === 'authenticated'
    ? <OwnedWalkSync key={state.user.id} owner={state.user.id} session={controller} /> : null;
}

function OwnedWalkSync({ owner, session }: { owner: number; session: SessionController }) {
  useEffect(() => {
    let stopped = false, running = false, needsPull = true;
    let nextAttempt = 0, failures = 0;
    let halted = false, failedRevision: number | null = null;
    async function run(force = false) {
      if (stopped || running || AppState.currentState !== 'active') return;
      running = true;
      let revision: number | null = null;
      try {
        const local = await walkStorage(owner).read();
        revision = local?.revision ?? null;
        if (!force && ((!needsPull && !walkNeedsSync(local)) || Date.now() < nextAttempt || (halted && failedRevision === revision))) return;
        if (stopped) return;
        await syncWalk(owner, session);
        failures = 0; nextAttempt = 0; halted = false; needsPull = false;
      } catch (error) {
        if (stopped) return;
        const retryable = error instanceof ApiError && (['network', 'timeout', 'cancelled'].includes(error.kind) || error.status === 429 || (error.status !== undefined && error.status >= 500));
        if (retryable) {
          failures++;
          nextAttempt = Date.now() + Math.max(error.retryAfterMs ?? 0, Math.min(60000, 15000 * 2 ** Math.min(failures - 1, 2)));
        } else { halted = true; failedRevision = revision; }
      } finally { running = false; }
    }
    void run(true);
    const timer = setInterval(() => { void run(); }, 15000);
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') { needsPull = true; void run(true); }
    });
    return () => { stopped = true; clearInterval(timer); listener.remove(); cancelWalkSync(owner); };
  }, [owner, session]);
  return null;
}
