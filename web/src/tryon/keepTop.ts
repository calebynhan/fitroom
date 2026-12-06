// The trousers pass must not redraw the top. The model is shown the photo from the chest down, already wearing the top,
// and regenerates the boundary between the two: on a real run (black tee, then beige trousers) it drew the trousers
// 3.4 cm up over the tee's hem. The finished photo then showed a shorter tee than the top pass had drawn, and the hem
// lock, which reads the hem on the photo wearing only the top, moved a hem that was no longer there. So in the trousers
// pass the photo-wearing-the-top is kept wherever the top is: everything above its hem, across its width.
import type { Body } from '../photos/body';
import { changedMask } from './composite';
import { followFabric, garmentParts, measureHem, shadowOf } from './hemLock';

/** The photo's landmarks seen from inside a crop of it (`box` in the photo's pixels): shares of the crop's width / height. */
export function bodyInBox(body: Body, box: { x: number; y: number; w: number; h: number }, photoWidth: number, photoHeight: number): Body {
  return body.map((p) => ({ ...p, x: (p.x * photoWidth - box.x) / box.w, y: (p.y * photoHeight - box.y) / box.h }));
}

/** Pixels of something else bridged while following the fabric (a seam, a speck). */
const GAP = 3;
/** How far the top is followed beside the hem's columns (to its own edge) and under the hem (is this a sleeve?), as a share of the shoulder-to-hip length (~4 cm). */
const SIDE_REACH = 0.08;

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
}

/**
 * Where to keep the photo wearing the top (1) instead of the trousers pass's output (0), row-major, w x h. `photo` =
 * the shopper's photo, `wearing` = the same wearing the top (RGBA, the same part of both), `body` = landmarks in that
 * part. Null when the top's hem can't be read, or it is tucked in (then the waistband decides where the top ends).
 *
 * In the hem's columns: everything above the hem, which each column follows down the fabric itself (a pixel close to
 * the ones above it, in colour and above all in hue), so it stops at the hem and not in the shadow the top casts on
 * the trousers under it; a column that can't be read (a fold, a hand in front) takes its neighbours' median. Columns
 * at either end where the fabric runs on past the hem are a long sleeve hanging against the body: they are left to the
 * pass whole, rather than cut across at the hem's height. Beside the hem's columns (not beside a sleeve), each row is
 * followed out to the top's own edge: fabric, or the fabric in shadow (the dark strip between the body and an arm),
 * never skin. The last row of the top is left to the pass: it is blended with the old trousers' colour. Whatever is
 * kept is the photo the pass started from, so a column read too high only keeps less.
 */
export function topKeep(photo: Uint8ClampedArray, wearing: Uint8ClampedArray, w: number, h: number, body: Body): Float32Array | null {
  const hem = measureHem(photo, wearing, w, h, body);
  if (!hem || body.length < 33) return null;
  const shoulders = ((body[11].y + body[12].y) / 2) * h;
  const hips = ((body[23].y + body[24].y) / 2) * h;
  const len = hips - shoulders;
  if (!(len > 10) || hem.row < hips - 0.05 * len) return null;
  const changed = changedMask(photo, wearing, w, h);
  const parts = garmentParts(photo, wearing, w, h, body);
  const x0 = Math.max(0, Math.ceil(hem.x0));
  const x1 = Math.min(w - 1, Math.floor(hem.x1));
  const from = Math.max(1, Math.round(hem.row - 0.2 * len));
  // a column's hem is looked for down to `limit`; fabric that goes on to `far` (4 cm under the hem) is not ending there
  const limit = Math.min(h - 1, Math.round(hem.row + 0.01 * h));
  const far = Math.min(h - 1, Math.round(hem.row + SIDE_REACH * len));
  const edges: number[] = [];
  const past: boolean[] = [];
  for (let x = x0; x <= x1; x += 1) {
    let y = from;
    while (y < from + 4 && !changed[y * w + x]) y += 1;
    if (!changed[y * w + x]) {
      edges.push(NaN);
      past.push(false);
      continue;
    }
    const c = [0, 1, 2].map((k) => wearing[(y * w + x) * 4 + k]);
    let last = y;
    for (let yy = y + 1; yy <= far && yy - last <= GAP; yy += 1) {
      const i = yy * w + x;
      // above the hem as read, the fabric goes on whether or not it differs from the photo: where the shopper's own top
      // had a dark print the new navy tee matches it, and a column that stopped there kept a staircase above the hem
      // (server, 2026-12-06). Below it only changed pixels count: unchanged ones there are the photo (a dark doorway
      // beside the tee ran on past the hem, and those columns were dropped as a sleeve)
      if ((changed[i] || yy <= hem.row) && followFabric(wearing, i * 4, c)) last = yy;
      else if (changed[i] && parts?.grown(x, yy)) {
        // the garment as the hem lock reads it, grown along the fabric from any side (garmentParts): a lighter hem band
        // the walk down one column can't step onto is still the top, and the trousers pass must not redraw it (a server
        // run, 2026-12-06: kept without its 2.8 cm band, the finished tee came out that much shorter and read `redrawn`)
        last = yy;
        for (let k = 0; k < 3; k += 1) c[k] = wearing[i * 4 + k];
      }
    }
    edges.push(Math.min(last, limit));
    past.push(far > limit && last >= far);
  }
  // a sleeve against the body: at the ends of the hem's columns, fabric that runs on far past the hem
  const mostlyPast = (i: number, dir: 1 | -1) => {
    let n = 0;
    let m = 0;
    for (let k = 0; k < 5 && i + dir * k >= 0 && i + dir * k < past.length; k += 1) {
      m += 1;
      if (past[i + dir * k]) n += 1;
    }
    return n * 2 > m;
  };
  let a = 0;
  let b = edges.length - 1;
  while (a <= b && mostlyPast(a, 1)) a += 1;
  while (b >= a && mostlyPast(b, -1)) b -= 1;
  if (b - a + 1 < 0.5 * edges.length) return null;
  const sleeve = { left: a > 0, right: b < edges.length - 1 };
  // elsewhere a column that runs past the hem can't be read (a shadow under the hem in the top's own colour)
  const own = edges.slice(a, b + 1).map((e, i) => (past[a + i] ? NaN : e));
  const read = own.filter((e) => !Number.isNaN(e));
  if (read.length < 0.5 * own.length) return null;
  const overall = median(read);
  const half = Math.max(2, Math.round(0.03 * len));
  const keep = new Float32Array(w * h);
  const edgeAt: number[] = [];
  for (let i = 0; i < own.length; i += 1) {
    const near = own.slice(Math.max(0, i - half), i + half + 1).filter((e) => !Number.isNaN(e));
    const edge = Math.min(h, Math.round(near.length > 0 ? median(near) : overall));
    edgeAt.push(edge);
    for (let y = 0; y < edge; y += 1) keep[y * w + x0 + a + i] = 1;
  }
  // beside the hem's columns, out to the top's own edge in each row
  const reach = Math.round(SIDE_REACH * len);
  for (const [start, dir, edge, beside] of [[x0 + a, -1, edgeAt[0], sleeve.left], [x0 + b, 1, edgeAt[edgeAt.length - 1], sleeve.right]] as const) {
    if (beside) continue;
    const ends: number[] = [];
    for (let y = 0; y < edge; y += 1) {
      // from the top's last pixel in this row at that end (a row narrower than the hem's columns has none: nothing to follow)
      let at = start;
      while (Math.abs(at - start) <= GAP && !changed[y * w + at]) at -= dir;
      let end = start;
      if (changed[y * w + at]) {
        const fabric = [0, 1, 2].map((k) => wearing[(y * w + at) * 4 + k]);
        const c = [...fabric];
        end = at;
        for (let x = at + dir; x >= 0 && x < w && Math.abs(x - start) <= reach && Math.abs(x - end) <= GAP; x += dir) {
          const i = (y * w + x) * 4;
          if (followFabric(wearing, i, c) || shadowOf(wearing, i, fabric)) end = x;
        }
      }
      ends.push(end);
    }
    // an even edge: each row takes the median of the rows around it (a row read on its own leaves a ragged line)
    for (let y = 0; y < edge; y += 1) {
      const end = Math.round(median(ends.slice(Math.max(0, y - 3), y + 4)));
      for (let x = start + dir; dir * (end - x) >= 0; x += dir) keep[y * w + x] = 1;
    }
  }
  return keep;
}
