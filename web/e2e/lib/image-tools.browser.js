(() => {
  const SPACE_W = 576;
  const SPACE_H = 864;
  const MATCH_LIMIT = 24;

  const SHAPES = {
    tee: {
      outline: [[0.42, 0.17], [0.3, 0.2], [0.14, 0.32], [0.21, 0.43], [0.31, 0.37], [0.31, 0.82], [0.69, 0.82], [0.69, 0.37], [0.79, 0.43], [0.86, 0.32], [0.7, 0.2], [0.58, 0.17]],
      bands: [[[0.31, 0.8], [0.69, 0.8], [0.69, 0.82], [0.31, 0.82]]],
    },
    sweater: {
      outline: [[0.42, 0.17], [0.3, 0.2], [0.1, 0.74], [0.18, 0.76], [0.31, 0.4], [0.31, 0.82], [0.69, 0.82], [0.69, 0.4], [0.82, 0.76], [0.9, 0.74], [0.7, 0.2], [0.58, 0.17]],
      bands: [
        [[0.31, 0.78], [0.69, 0.78], [0.69, 0.82], [0.31, 0.82]],
        [[0.113, 0.705], [0.193, 0.725], [0.18, 0.76], [0.1, 0.74]],
        [[0.887, 0.705], [0.807, 0.725], [0.82, 0.76], [0.9, 0.74]],
      ],
    },
    dress: {
      outline: [[0.42, 0.12], [0.36, 0.13], [0.34, 0.3], [0.33, 0.46], [0.24, 0.92], [0.76, 0.92], [0.67, 0.46], [0.66, 0.3], [0.64, 0.13], [0.58, 0.12]],
      bands: [[[0.33, 0.44], [0.67, 0.44], [0.672, 0.47], [0.328, 0.47]]],
    },
    pants: {
      outline: [[0.32, 0.18], [0.68, 0.18], [0.7, 0.3], [0.67, 0.94], [0.55, 0.94], [0.5, 0.4], [0.45, 0.94], [0.33, 0.94], [0.3, 0.3]],
      bands: [[[0.32, 0.18], [0.68, 0.18], [0.685, 0.21], [0.315, 0.21]]],
    },
  };
  const NECK_DIP = [0.5, 0.25];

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

  function samplePoints(w, h, cols, rows) {
    const points = [];
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) points.push([Math.floor(((c + 0.5) / cols) * w), Math.floor(((r + 0.5) / rows) * h)]);
    }
    return points;
  }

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

    async answer({ cropB64, cropType, unchanged = false }) {
      const crop = await decode(cropB64, cropType);
      if (unchanged) {
        const box = { x: 0, y: 0, w: crop.width, h: crop.height };
        const canvas = cutRegion(crop, box);
        crop.bitmap.close();
        return { b64: await encode(canvas, 'image/jpeg', 0.92), type: 'image/jpeg', kind: 'unchanged', crop: { width: crop.width, height: crop.height }, box, cost: null, output: { width: canvas.width, height: canvas.height } };
      }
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
        kind: wholePhoto ? 'whole' : matched ? 'crop' : 'unmatched',
        crop: { width: crop.width, height: crop.height },
        box,
        cost: found ? Math.round(found.cost * 10) / 10 : null,
        output: { width: canvas.width, height: canvas.height },
      };
    },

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

    async drawStandIn({ kind, shape, hex, backdrop, width, height }) {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = kind === 'chip' ? hex : backdrop;
      ctx.fillRect(0, 0, width, height);
      if (kind !== 'chip') {
        const { outline, bands } = SHAPES[shape] ?? SHAPES.tee;
        const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
        const toward = 0.299 * r + 0.587 * g + 0.114 * b < 60 ? 255 : 0;
        const shade = `rgb(${[r, g, b].map((v) => Math.round(v + (toward - v) * 0.18)).join(',')})`;
        const at = ([x, y]) => [x * width, y * height];
        const path = (points, closeWithNeck) => {
          ctx.beginPath();
          ctx.moveTo(...at(points[0]));
          for (const point of points.slice(1)) ctx.lineTo(...at(point));
          if (closeWithNeck) ctx.quadraticCurveTo(...at(NECK_DIP), ...at(points[0]));
          ctx.closePath();
        };
        const top = shape !== 'pants';
        path(outline, top);
        ctx.fillStyle = hex;
        ctx.fill();
        ctx.lineJoin = 'round';
        ctx.lineWidth = 3;
        ctx.strokeStyle = shade;
        ctx.stroke();
        ctx.fillStyle = shade;
        for (const band of bands) {
          path(band, false);
          ctx.fill();
        }
        if (top) {
          const [first, last] = [outline[0], outline[outline.length - 1]];
          ctx.beginPath();
          ctx.moveTo(...at(last));
          ctx.quadraticCurveTo(...at(NECK_DIP), ...at(first));
          ctx.lineWidth = Math.round(width * 0.014);
          ctx.stroke();
        }
      }
      return { b64: await toBase64(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 })) };
    },
  };
})();
