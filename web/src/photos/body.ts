import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import type { PoseLandmarker } from '@mediapipe/tasks-vision';

export interface BodyPoint {
  x: number;
  y: number;
  v: number;
}
export type Body = BodyPoint[];

const MODEL_URL = '/pose/pose_landmarker_lite.task';
const CACHE = 3;

let landmarker: Promise<PoseLandmarker> | null = null;
const found = new Map<string, Promise<Body | null>>();

function load(): Promise<PoseLandmarker> {
  if (!landmarker) {
    landmarker = import('@mediapipe/tasks-vision')
      .then(({ PoseLandmarker }) =>
        PoseLandmarker.createFromOptions(
          { wasmLoaderPath, wasmBinaryPath },
          { baseOptions: { modelAssetPath: MODEL_URL, delegate: 'CPU' }, runningMode: 'IMAGE', numPoses: 1 },
        ),
      )
      .catch((err: unknown) => {
        landmarker = null;
        throw err;
      });
  }
  return landmarker;
}

async function detect(photo: string): Promise<Body | null> {
  const model = await load();
  const bitmap = await createImageBitmap(await (await fetch(photo)).blob());
  try {
    const points = model.detect(bitmap).landmarks[0];
    return points?.length === 33 ? points.map((p) => ({ x: p.x, y: p.y, v: p.visibility ?? 0 })) : null;
  } finally {
    bitmap.close();
  }
}

export function bodyOf(photo: string): Promise<Body | null> {
  let body = found.get(photo);
  if (!body) {
    body = detect(photo).catch((err: unknown) => {
      console.warn('[body] no landmarks; the try-on sends the whole photo', err);
      found.delete(photo);
      return null;
    });
    found.set(photo, body);
    while (found.size > CACHE) found.delete(found.keys().next().value!);
  }
  return body;
}

export function prefetchBody(photo: string): void {
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  if (saveData) return;
  const start = () => void bodyOf(photo);
  if ('requestIdleCallback' in window) window.requestIdleCallback(start, { timeout: 3000 });
  else setTimeout(start, 500);
}

export function keepBodies(photos: string[]): void {
  for (const key of found.keys()) if (!photos.includes(key)) found.delete(key);
}
