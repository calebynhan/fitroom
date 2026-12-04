// Runs inside a helper browser page (never the page under test): image work for the Space mock and the download check.
// Installed with page.addScriptTag; everything hangs off window.fitroomImageTools.
(() => {
  /** The Space returns at most this size (FASHN VTON v1.5 works at 576x864). */
  const SPACE_W = 576;
  const SPACE_H = 864;
  /** Mean luma difference per sample above which a crop is called unmatched (JPEG noise is ~2-6). */
  const MATCH_LIMIT = 24;

  const fromBase64 = (b64, type) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type });
  };

  const toBase64 = async (blob) => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  };

  /** Decoded image: the bitmap and its luma (0-255) per pixel. */
  async function decode(b64, type) {
    const bitmap = await createImageBitmap(fromBase64(b64, type));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    const luma = new Float32Array(bitmap.width * bitmap.height);
    for (let i = 0; i < luma.length; i += 1) luma[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    return { bitmap, luma, width: bitmap.width, height: bitmap.height };
  }

  /** Sample points spread over a w x h crop. */
  function samplePoints(w, h, cols, rows) {
    const points = [];
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) points.push([Math.floor(((c + 0.5) / cols) * w), Math.floor(((r + 0.5) / rows) * h)]);
    }
    return points;
  }

  /**
   * Mean luma difference between the crop and the photo region at (x, y). Each point is compared with both the
   * shopper's photo and the finished try-on, so a crop of a half-dressed photo (the trousers pass) matches too.
   */
  function cost(crop, [photo, tried], x, y, points) {
    let sum = 0;
    for (const [u, v] of points) {
      const c = crop.luma[v * crop.width + u];
      const at = (y + v) * photo.width + (x + u);
      sum += Math.min(Math.abs(c - photo.luma[at]), Math.abs(c - tried.luma[at]));
    }
    return sum / points.length;
  }

  function search(crop, refs, xs, ys, points) {
    let best = { x: 0, y: 0, cost: Infinity };
    for (const y of ys) {
      for (const x of xs) {
        const c = cost(crop, refs, x, y, points);
        if (c < best.cost) best = { x, y, cost: c };
      }
    }
    return best;
  }

  const range = (from, to, step) => {
    const out = [];
    for (let v = Math.max(0, from); v <= to; v += step) out.push(v);
    return out;
  };

  /**
   * Where the app's crop (cut at the photo's own resolution, frame.ts cropImage) sits in the photo: coarse grid, then
   * every pixel around the best. Null when the crop can't be a region of the photo.
   */
  function locate(crop, refs) {
    const maxX = refs[0].width - crop.width;
    const maxY = refs[0].height - crop.height;
    if (maxX < 0 || maxY < 0) return null;
    const coarse = search(crop, refs, range(0, maxX, 4), range(0, maxY, 4), samplePoints(crop.width, crop.height, 16, 24));
    const fine = search(
      crop,
      refs,
      range(coarse.x - 4, Math.min(maxX, coarse.x + 4), 1),
      range(coarse.y - 4, Math.min(maxY, coarse.y + 4), 1),
      samplePoints(crop.width, crop.height, 32, 48),
    );
    return fine;
  }

  async function encode(canvas, type, quality) {
    return toBase64(await canvas.convertToBlob({ type, quality }));
  }

  /** The finished try-on, cut to the region the app sent and sized like the Space's output. */
  function cutRegion(result, box) {
    const scale = Math.min(1, SPACE_W / box.w, SPACE_H / box.h);
    const canvas = new OffscreenCanvas(Math.round(box.w * scale), Math.round(box.h * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(result.bitmap, box.x, box.y, box.w, box.h, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  const state = { person: null, result: null };

  window.fitroomImageTools = {
    /** Loads the shopper's photo and the finished try-on (both the same framing and size). */
    async init({ personB64, personType, resultB64, resultType }) {
      state.person = await decode(personB64, personType);
      state.result = await decode(resultB64, resultType);
      if (state.person.width !== state.result.width || state.person.height !== state.result.height) {
        throw new Error(
          `fixtures differ in size: person ${state.person.width}x${state.person.height}, result ${state.result.width}x${state.result.height}`,
        );
      }
      return { width: state.person.width, height: state.person.height };
    },

    /**
     * What the Space would answer for this person image: the same region of the finished try-on. A whole-photo request
     * (no landmarks) gets the whole result; a crop that matches nowhere gets the whole result too, flagged.
     */
    async answer({ cropB64, cropType }) {
      const crop = await decode(cropB64, cropType);
      const whole = { x: 0, y: 0, w: state.result.width, h: state.result.height };
      const wholePhoto = crop.width >= whole.w || crop.height >= whole.h;
      const found = wholePhoto ? null : locate(crop, [state.person, state.result]);
      const matched = found !== null && found.cost <= MATCH_LIMIT;
      const box = matched ? { x: found.x, y: found.y, w: crop.width, h: crop.height } : whole;
      const canvas = cutRegion(state.result, box);
      crop.bitmap.close();
      return {
        b64: await encode(canvas, 'image/jpeg', 0.92),
        type: 'image/jpeg',
        /** whole: the app sent the whole photo; crop: a region it found; unmatched: a crop it couldn't place. */
        kind: wholePhoto ? 'whole' : matched ? 'crop' : 'unmatched',
        crop: { width: crop.width, height: crop.height },
        box,
        cost: found ? Math.round(found.cost * 10) / 10 : null,
        output: { width: canvas.width, height: canvas.height },
      };
    },

    /** Size of an image and the mean luma of a patch (fractions of the width / height) for content checks. */
    async inspect({ b64, type, patch }) {
      const img = await decode(b64, type);
      const x0 = Math.round(patch.x * img.width);
      const y0 = Math.round(patch.y * img.height);
      const x1 = Math.round((patch.x + patch.w) * img.width);
      const y1 = Math.round((patch.y + patch.h) * img.height);
      let sum = 0;
      let n = 0;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          sum += img.luma[y * img.width + x];
          n += 1;
        }
      }
      img.bitmap.close();
      return { width: img.width, height: img.height, patchLuma: n ? Math.round(sum / n) : null };
    },
  };
})();
