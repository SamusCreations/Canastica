// ============================================================================
// Receipt photo clean-up, "scanner app" style, all in the browser:
//   1. find the paper (brighter than the table) and crop to it
//   2. flatten the lighting (divide by a blurred background) and boost contrast
//   3. return a small grayscale JPEG: sharper text for the AI, fewer bytes to store
// Falls back to the original photo if anything fails or the crop looks wrong.
// ============================================================================

const MAX_SIDE = 1800;

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = dataUrl;
  });
}

/** Otsu threshold of a grayscale histogram. */
function otsu(gray: Uint8ClampedArray): number {
  const hist = new Array<number>(256).fill(0);
  for (const v of gray) hist[v]++;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

/** Bounding box of the paper: rows/columns where most pixels are "bright". */
function findPaper(gray: Uint8ClampedArray, w: number, h: number) {
  const t = otsu(gray);
  const rowHits = new Array<number>(h).fill(0);
  const colHits = new Array<number>(w).fill(0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (gray[y * w + x] > t) {
        rowHits[y]++;
        colHits[x]++;
      }
    }
  }
  const band = (hits: number[], size: number, other: number) => {
    const min = other * 0.35;
    let a = 0;
    while (a < size && hits[a] < min) a++;
    let b = size - 1;
    while (b > a && hits[b] < min) b--;
    return [a, b] as const;
  };
  const [top, bottom] = band(rowHits, h, w);
  const [left, right] = band(colHits, w, h);
  return { left, top, right, bottom };
}

/** Separable box blur (used to estimate the uneven lighting of the photo). */
function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / (2 * r + 1);
      acc += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / (2 * r + 1);
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

export interface EnhanceResult {
  dataUrl: string;
  cropped: boolean;
}

/** Crops and cleans a receipt photo. Non-image data URLs come back untouched. */
export async function enhanceReceiptPhoto(dataUrl: string): Promise<EnhanceResult> {
  if (!/^data:image\/(jpeg|jpg|png|webp|heic|heif)/i.test(dataUrl)) return { dataUrl, cropped: false };
  try {
    const img = await loadImage(dataUrl);
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { dataUrl, cropped: false };
    ctx.drawImage(img, 0, 0, w, h);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    const gray = new Uint8ClampedArray(w * h);
    for (let i = 0; i < w * h; i++) gray[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];

    // 1. Crop to the paper (only when it clearly is a smaller, sensible area)
    const box = findPaper(gray, w, h);
    const bw = box.right - box.left;
    const bh = box.bottom - box.top;
    const area = (bw * bh) / (w * h);
    const crop = area > 0.12 && area < 0.95 && bw > 120 && bh > 120;
    const pad = 8;
    const cx = crop ? Math.max(0, box.left - pad) : 0;
    const cy = crop ? Math.max(0, box.top - pad) : 0;
    const cw = crop ? Math.min(w - cx, bw + pad * 2) : w;
    const ch = crop ? Math.min(h - cy, bh + pad * 2) : h;

    const src = new Float32Array(cw * ch);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) src[y * cw + x] = gray[(y + cy) * w + (x + cx)];

    // 2. Flatten lighting: pixel / local background, then stretch the levels
    const bg = boxBlur(src, cw, ch, Math.max(12, Math.round(Math.min(cw, ch) / 24)));
    const flat = new Float32Array(cw * ch);
    for (let i = 0; i < flat.length; i++) flat[i] = Math.min(1.2, src[i] / Math.max(1, bg[i]));
    const sorted = Float32Array.from(flat).sort();
    const lo = sorted[Math.floor(sorted.length * 0.02)];
    const hi = sorted[Math.floor(sorted.length * 0.9)];
    const range = Math.max(0.05, hi - lo);

    const out = ctx.createImageData(cw, ch);
    for (let i = 0; i < flat.length; i++) {
      // levels + a gentle S-curve: paper goes white, ink goes dark
      let v = (flat[i] - lo) / range;
      v = Math.min(1, Math.max(0, v));
      v = v < 0.5 ? 2 * v * v : 1 - 2 * (1 - v) * (1 - v);
      const g = Math.round(v * 255);
      out.data[i * 4] = g;
      out.data[i * 4 + 1] = g;
      out.data[i * 4 + 2] = g;
      out.data[i * 4 + 3] = 255;
    }
    canvas.width = cw;
    canvas.height = ch;
    ctx.putImageData(out, 0, 0);
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.72), cropped: crop };
  } catch {
    return { dataUrl, cropped: false };
  }
}
