import {ApiError} from '../../api/errors';
import {walkNeedsSync} from '../../walks/session';
import NetInfo from '@react-native-community/netinfo';
import { Text } from '../ui/ThemedText';
import { useCallback, useRef, useState } from 'react';

import { router, useFocusEffect } from 'expo-router';
import * as Crypto from 'expo-crypto';
import { useSession } from '../../auth/SessionProvider';
import { syncWalk } from '../../walks/diary';
import { walkTime } from '../../walks/format';
import { walkStorage } from '../../walks/storage';
import type { WalkInput, WalkVariant } from '../../walks/types';
import { AppButton } from '../ui/AppButton';

type Props = {
  request: WalkInput;
  variant: WalkVariant;
  timezone: string;
  disabled: boolean;
  onRebuild: () => void;
  onStartingChange: (starting: boolean) => void;
};

export function StartWalkButton({ request, variant, timezone, disabled, onRebuild, onStartingChange }: Props) {
  const { state, controller } = useSession();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [acceptSchedule, setAcceptSchedule] = useState(false);
  const starting = useRef(false), focused = useRef(false), focusEpoch = useRef(0);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    focusEpoch.current++;
    return () => { focused.current = false; focusEpoch.current++; };
  }, []));

  function needsConfirmation(confirmed: boolean) {
    if (confirmed || Math.abs(Date.now() - Date.parse(request.start_at)) <= 15 * 60 * 1000) return false;
    setAcceptSchedule(true);
    setMessage(`Начало по плану — ${walkTime(request.start_at, timezone)}. Можно начать сейчас по этому расписанию или перестроить маршрут на текущее время.`);
    return true;
  }

  async function start(confirmed: boolean) {
    if (starting.current || disabled || state.status !== 'authenticated' || !focused.current) return;
    if (needsConfirmation(confirmed)) return;
    const owner = state.user.id, epoch = focusEpoch.current;
    const canContinue = () => {
      const current = controller.getSnapshot();
      return focused.current && epoch === focusEpoch.current && current.status === 'authenticated' && current.user.id === owner;
    };
    starting.current = true;
    setBusy(true); setMessage(''); onStartingChange(true);
    try {
      const network = await NetInfo.fetch();
      const local = () => walkStorage(owner).read();
      const old = network.isConnected===false || network.isInternetReachable===false
        ? await local()
        : await syncWalk(owner, controller).catch(error=>{
          if(error instanceof ApiError && ['network','timeout'].includes(error.kind))return local();
          throw error;
        });
      if(old?.status==='finished' && walkNeedsSync(old))throw Error('Сначала синхронизируйте предыдущую прогулку.');
      if (!canContinue()) return;
      if (old && old.status !== 'finished') { router.push('/walks/active'); return; }
      // Synchronization can take long enough to make a previously fresh plan stale.
      if (needsConfirmation(confirmed)) return;
      await walkStorage(owner).start(Crypto.randomUUID(), request, variant, timezone, Date.now());
      if (canContinue()) router.push('/walks/active');
    } catch (error) {
      if (canContinue()) setMessage(error instanceof Error ? error.message : 'Не удалось сохранить прогулку.');
    } finally {
      starting.current = false;
      setBusy(false);
      onStartingChange(false);
    }
  }

  if (state.status !== 'authenticated') return <>
    <Text>Войдите, чтобы начать прогулку и сохранять её прогресс.</Text>
    <AppButton title="Войти" disabled={disabled} onPress={() => router.push('/auth')} />
  </>;
  return <>
    {message ? <Text accessibilityLiveRegion="polite">{message}</Text> : null}
    {acceptSchedule && <AppButton title="Перестроить на текущее время" variant="secondary" disabled={disabled || busy} onPress={onRebuild} />}
    <AppButton
      title={acceptSchedule ? 'Начать сейчас по этому плану' : 'Начать прогулку'}
      disabled={disabled || variant.stops.length === 0}
      loading={busy}
      onPress={() => void start(acceptSchedule)}
    />
  </>;
}
