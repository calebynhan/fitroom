import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import { PoseLandmarker } from '@mediapipe/tasks-vision';

export interface PoseMask {
  w: number;
  h: number;
  pts: [number, number, number][];
  mask: string;
}

let lm: Promise<PoseLandmarker> | null = null;

function load(): Promise<PoseLandmarker> {
  lm ??= PoseLandmarker.createFromOptions(
    { wasmLoaderPath, wasmBinaryPath },
    { baseOptions: { modelAssetPath: '/pose/pose_landmarker_lite.task', delegate: 'CPU' }, runningMode: 'IMAGE', numPoses: 1, outputSegmentationMasks: true },
  );
  return lm;
}

export async function poseMask(url: string): Promise<PoseMask | null> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const landmarker = await load();
  const r = landmarker.detect(img);
  const p = r.landmarks[0];
  const m = r.segmentationMasks?.[0];
  if (!p || !m) return null;
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const conf = m.getAsFloat32Array();
  const canvas = document.createElement('canvas');
  canvas.width = m.width;
  canvas.height = m.height;
  const ctx = canvas.getContext('2d')!;
  const data = ctx.createImageData(m.width, m.height);
  for (let i = 0; i < conf.length; i += 1) {
    const v = Math.round(conf[i] * 255);
    data.data.set([v, v, v, 255], i * 4);
  }
  ctx.putImageData(data, 0, 0);
  m.close();
  return { w, h, pts: p.map((q) => [q.x * w, q.y * h, q.visibility ?? 0]), mask: canvas.toDataURL('image/png') };
}
