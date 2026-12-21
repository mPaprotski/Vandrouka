import type { WalkResult } from './types.ts';

export function resultScreen({variants}: Pick<WalkResult, 'variants'>) {
  return variants.length === 1
    ? { pathname: '/walks/preview' as const, params: { variantId: variants[0].variant_id } }
    : '/walks/variants' as const;
}

export function resultTransition(platform: string) {
  return platform === 'android' ? { animation: 'none' as const } : {};
}

// Opt-in USB profiling. No identifiers, payloads or location data.
export function routeMark(stage: 'submit' | 'post' | 'accepted' | 'poll' | 'response' | 'decoded' | 'saved' | 'push' | 'layout') {
  if (process.env.EXPO_PUBLIC_ROUTE_TIMING === '1') {
    console.info(`route-timing ${stage} ${Math.round(performance.now())}`);
  }
}
