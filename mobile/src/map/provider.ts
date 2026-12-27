export type Choice = 'ask' | 'offline' | 'yandex';

type MapOptions = {
  configured: boolean;
  choice: Choice;
  focused: boolean;
  connected: boolean | null;
  reachable: boolean | null;
  picking: boolean;
};

export function mapMode(options: MapOptions) {
  const { configured, choice, focused, connected, reachable, picking } = options;
  if (!configured || !focused || !connected || reachable !== true || picking) return 'offline';
  return choice;
}

export function mapOwner(state: {status: string; user?: {id: number}}) {
  if (state.status === 'guest') return 'guest';
  if (state.status === 'authenticated' && state.user) return 'user-' + state.user.id;
  return null;
}
