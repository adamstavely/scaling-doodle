import { mask, maskBytes, maskFromBytes, state } from './state';

export type MaskEdit = 'grow' | 'shrink' | 'feather' | 'invert';

/** Each grow, shrink or feather moves the edge by this fraction of the mask's long edge. */
const STEP = 0.01;

/** Largest (grow) or smallest (shrink) value within `r` px along rows, then along columns. */
function rank(src: Uint8Array, w: number, h: number, r: number, grow: boolean): Uint8Array {
  const pass = (from: Uint8Array, lines: number, length: number, lineStep: number, step: number) => {
    const to = new Uint8Array(from.length);
    for (let l = 0; l < lines; l++) {
      const o = l * lineStep;
      for (let x = 0; x < length; x++) {
        let v = grow ? 0 : 255;
        const lo = Math.max(0, x - r);
        const hi = Math.min(length - 1, x + r);
        for (let k = lo; k <= hi; k++) {
          const s = from[o + k * step];
          if (grow ? s > v : s < v) v = s;
        }
        to[o + x * step] = v;
      }
    }
    return to;
  };
  return pass(pass(src, h, w, w, 1), w, h, 1, w);
}

/** Two box blurs along rows and columns: close to a Gaussian, so the edge fades smoothly. */
function blur(src: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const pass = (from: Uint8Array, lines: number, length: number, lineStep: number, step: number) => {
    const to = new Uint8Array(from.length);
    const last = length - 1;
    for (let l = 0; l < lines; l++) {
      const o = l * lineStep;
      let sum = 0;
      for (let x = -r; x <= r; x++) sum += from[o + Math.min(last, Math.max(0, x)) * step];
      for (let x = 0; x < length; x++) {
        to[o + x * step] = Math.round(sum / (2 * r + 1));
        sum += from[o + Math.min(last, x + r + 1) * step] - from[o + Math.max(0, x - r) * step];
      }
    }
    return to;
  };
  let out = src;
  for (let i = 0; i < 2; i++) out = pass(pass(out, h, w, w, 1), w, h, 1, w);
  return out;
}

/** Changes the whole protect mask: grow or shrink its edge, feather it, or swap protected and unprotected. */
export function editMask(edit: MaskEdit) {
  const canvas = mask.value;
  const bytes = maskBytes();
  if (!canvas || !bytes) return;
  const { width: w, height: h } = canvas;
  const r = Math.max(1, Math.round(Math.max(w, h) * STEP));
  const out =
    edit === 'invert'
      ? bytes.map((v) => 255 - v)
      : edit === 'feather'
        ? blur(bytes, w, h, r)
        : rank(bytes, w, h, r, edit === 'grow');
  maskFromBytes(out, w, h);
  state.showMask = true;
}
