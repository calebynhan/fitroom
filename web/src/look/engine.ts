import { useMemo } from 'react';
import type { View } from '@api/look';
import { useApp } from '../state/store';
import { cancelTryOn, makeTryOnLook, retryTryOnView, tryOnInput } from '../tryon/shoot';
import type { LookCaption } from './request';
import { makeLook, retryView } from './shoot';
import { useLookInput } from './useLookInput';

export type Engine = 'space' | 'openai';
export const ENGINE: Engine = import.meta.env.VITE_PHOTO_ENGINE === 'openai' ? 'openai' : 'space';
export const TRY_ON = ENGINE === 'space';

export function engineViews(): View[] {
  return TRY_ON ? ['front'] : ['front', 'three_quarter', 'side', 'back'];
}

export type ShotInput = { ready: true; key: string; caption: LookCaption; order: View[] } | { ready: false; missing: string[] };

function useTryOnInput(): ShotInput {
  const catalog = useApp((s) => s.catalog);
  const outfit = useApp((s) => s.outfit);
  const photos = useApp((s) => s.photos);
  const photoVersion = useApp((s) => s.photoVersion);
  return useMemo(() => tryOnInput({ catalog, outfit, photos, photoVersion }), [catalog, outfit, photos, photoVersion]);
}

function useGeneratedInput(): ShotInput {
  const input = useLookInput();
  return useMemo(() => (input.ready ? { ready: true, key: input.key, caption: input.caption, order: engineViews() } : input), [input]);
}

export const useShotInput: () => ShotInput = TRY_ON ? useTryOnInput : useGeneratedInput;

export function makeShots(): Promise<void> {
  return TRY_ON ? makeTryOnLook() : makeLook();
}

export function retryShot(key: string, view: View): Promise<void> {
  return TRY_ON ? retryTryOnView(key, view) : retryView(key, view);
}

export const cancelShots: (() => void) | null = TRY_ON ? cancelTryOn : null;
