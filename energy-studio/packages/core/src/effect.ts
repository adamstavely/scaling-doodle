import { AffectedArea, AxisLayer, BlendMode, EffectParams, RenderOptions } from './types';

/** Any RGBA byte buffer: ImageData.data in the browser, a Buffer from sharp on the server. */
export type PixelBuffer = Uint8ClampedArray | Uint8Array;

export const DEFAULT_EFFECT: EffectParams = {
  mode: 'straight',
  area: 'left',
  axis: 0.4,
  blending: 0.1,
  angle: 18,
  flare: 0.5,
  sampleOffset: 0,
  wave: 0.4,
  length: 1,
  fade: 0,
  centerX: 0.5,
  centerY: 0.5,
  hue: 0,
  saturation: 1,
  tintAmount: 0,
  tintStart: '#5b8cff',
  tintEnd: '#ff4fd8',
  glow: 0,
  extraAxes: [],
  blend: 'normal',
  opacity: 1,
  grain: 0,
  softness: 0,
  rgbSplit: 0,
  curve: 0,
  curveAt: 0.5,
};

export const BLEND_MODES: BlendMode[] = ['normal', 'screen', 'add', 'lighten', 'overlay', 'soft-light', 'multiply'];

/** Most further axes an effect can have. */
export const MAX_EXTRA_AXES = 3;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const smooth = (t: number) => t * t * (3 - 2 * t);

/**
 * A complete, plain copy of the settings: missing fields (older saved settings or API callers) take their
 * defaults, and reactive proxies are read once.
 */
export function normalizeEffect(p: Partial<EffectParams>): EffectParams {
  const d = DEFAULT_EFFECT;
  return {
    mode: p.mode ?? d.mode,
    area: p.area ?? d.area,
    axis: num(p.axis, d.axis),
    blending: num(p.blending, d.blending),
    angle: num(p.angle, d.angle),
    flare: num(p.flare, d.flare),
    sampleOffset: num(p.sampleOffset, d.sampleOffset),
    wave: num(p.wave, d.wave),
    length: num(p.length, d.length),
    fade: num(p.fade, d.fade),
    centerX: num(p.centerX, d.centerX),
    centerY: num(p.centerY, d.centerY),
    hue: num(p.hue, d.hue),
    saturation: num(p.saturation, d.saturation),
    tintAmount: num(p.tintAmount, d.tintAmount),
    tintStart: p.tintStart ?? d.tintStart,
    tintEnd: p.tintEnd ?? d.tintEnd,
    glow: num(p.glow, d.glow),
    extraAxes: (p.extraAxes ?? []).slice(0, MAX_EXTRA_AXES).map((a) => ({ area: a.area, axis: num(a.axis, 0.5) })),
    blend: p.blend && BLEND_MODES.includes(p.blend) ? p.blend : d.blend,
    opacity: num(p.opacity, d.opacity),
    grain: num(p.grain, d.grain),
    softness: num(p.softness, d.softness),
    rgbSplit: num(p.rgbSplit, d.rgbSplit),
    curve: num(p.curve, d.curve),
    curveAt: num(p.curveAt, d.curveAt),
  };
}

export function parseHex(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [255, 255, 255];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Color treatment of the streaks: hue and saturation (one matrix), tint gradient, glow. */
class Color {
  private readonly m: number[] | null;
  private readonly tintAmount: number;
  private readonly t0: [number, number, number];
  private readonly t1: [number, number, number];
  private readonly glow: number;
  readonly out = new Float32Array(3);

  constructor(e: EffectParams) {
    const sat = clamp(e.saturation, 0, 2);
    const hue = clamp(e.hue, -180, 180);
    // CSS filter matrices (hue-rotate then saturate), combined.
    if (hue !== 0 || sat !== 1) {
      const a = (hue * Math.PI) / 180;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const h = [
        0.213 + cos * 0.787 - sin * 0.213, 0.715 - cos * 0.715 - sin * 0.715, 0.072 - cos * 0.072 + sin * 0.928,
        0.213 - cos * 0.213 + sin * 0.143, 0.715 + cos * 0.285 + sin * 0.14, 0.072 - cos * 0.072 - sin * 0.283,
        0.213 - cos * 0.213 - sin * 0.787, 0.715 - cos * 0.715 + sin * 0.715, 0.072 + cos * 0.928 + sin * 0.072,
      ];
      const s = [
        0.213 + 0.787 * sat, 0.715 - 0.715 * sat, 0.072 - 0.072 * sat,
        0.213 - 0.213 * sat, 0.715 + 0.285 * sat, 0.072 - 0.072 * sat,
        0.213 - 0.213 * sat, 0.715 - 0.715 * sat, 0.072 + 0.928 * sat,
      ];
      const m: number[] = [];
      for (let r = 0; r < 3; r++)
        for (let c = 0; c < 3; c++) m.push(s[r * 3] * h[c] + s[r * 3 + 1] * h[3 + c] + s[r * 3 + 2] * h[6 + c]);
      this.m = m;
    } else {
      this.m = null;
    }
    this.tintAmount = clamp(e.tintAmount, 0, 1);
    this.t0 = parseHex(e.tintStart);
    this.t1 = parseHex(e.tintEnd);
    this.glow = clamp(e.glow, 0, 1);
  }

  /** Writes the treated color to `out`. `t` is how far along the streak the pixel is (0 at the axis, 1 at its end). */
  apply(r: number, g: number, b: number, t: number) {
    const m = this.m;
    if (m) {
      const r2 = m[0] * r + m[1] * g + m[2] * b;
      const g2 = m[3] * r + m[4] * g + m[5] * b;
      const b2 = m[6] * r + m[7] * g + m[8] * b;
      r = r2;
      g = g2;
      b = b2;
    }
    const k = this.tintAmount;
    if (k > 0) {
      // The tint keeps the streak's light and dark: mid grey becomes the tint itself.
      const lum = ((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255) * 2;
      const t0 = this.t0;
      const t1 = this.t1;
      r += ((t0[0] + (t1[0] - t0[0]) * t) * lum - r) * k;
      g += ((t0[1] + (t1[1] - t0[1]) * t) * lum - g) * k;
      b += ((t0[2] + (t1[2] - t0[2]) * t) * lum - b) * k;
    }
    if (this.glow > 0) {
      const f = 1 - t;
      const lift = this.glow * f * f * 0.85;
      r += (255 - r) * lift;
      g += (255 - g) * lift;
      b += (255 - b) * lift;
    }
    this.out[0] = r < 0 ? 0 : r > 255 ? 255 : r;
    this.out[1] = g < 0 ? 0 : g > 255 ? 255 : g;
    this.out[2] = b < 0 ? 0 : b > 255 ? 255 : b;
  }
}

/** Puts a streak pixel of weight `w` over what the layer already holds there (straight alpha). */
function over(L: Uint8ClampedArray, i: number, c: Float32Array, w: number) {
  const a0 = L[i + 3] / 255;
  const a = w + a0 * (1 - w);
  if (a <= 0) return;
  const k1 = w / a;
  const k0 = 1 - k1;
  L[i] = c[0] * k1 + L[i] * k0;
  L[i + 1] = c[1] * k1 + L[i + 1] * k0;
  L[i + 2] = c[2] * k1 + L[i + 2] * k0;
  L[i + 3] = a * 255;
}

/** How opaque a streak is `d` px from its start: soft blend at the axis, cut at its length, optional fade-out. */
function weightAt(d: number, lengthPx: number, blendWidth: number, fade: number): number {
  if (d > lengthPx) return 0;
  let w = 1;
  if (blendWidth > 0 && d < blendWidth) w = smooth(d / blendWidth);
  if (fade > 0) w *= 1 - fade * smooth(d / lengthPx);
  return w;
}

let scratch: Uint8ClampedArray | null = null;
/** A zeroed RGBA layer, reused between calls so animation frames don't allocate. */
function layerBuffer(bytes: number) {
  if (!scratch || scratch.length < bytes) scratch = new Uint8ClampedArray(bytes);
  else scratch.fill(0, 0, bytes);
  return scratch.subarray(0, bytes);
}

let scratch2: Uint8ClampedArray | null = null;
/** A second working buffer (contents undefined), for the softness and color-split passes. */
function tempBuffer(bytes: number) {
  if (!scratch2 || scratch2.length < bytes) scratch2 = new Uint8ClampedArray(bytes);
  return scratch2.subarray(0, bytes);
}

/** One pass of a box blur along rows (step 4) or columns (step width × 4), clamping at the edges. */
function boxPass(src: Uint8ClampedArray, dst: Uint8ClampedArray, lines: number, length: number, lineStep: number, step: number, r: number) {
  const div = 2 * r + 1;
  const last = length - 1;
  for (let l = 0; l < lines; l++) {
    const o = l * lineStep;
    for (let k = 0; k < 4; k++) {
      let sum = 0;
      for (let x = -r; x <= r; x++) sum += src[o + (x < 0 ? 0 : x > last ? last : x) * step + k];
      for (let x = 0; x < length; x++) {
        dst[o + x * step + k] = sum / div;
        const xin = x + r + 1;
        const xout = x - r;
        sum += src[o + (xin > last ? last : xin) * step + k] - src[o + (xout < 0 ? 0 : xout) * step + k];
      }
    }
  }
}

/** Blurs the streak layer (premultiplied, so transparent pixels don't darken the edges). */
function soften(L: Uint8ClampedArray, width: number, height: number, r: number) {
  for (let i = 0; i < L.length; i += 4) {
    const a = L[i + 3];
    if (a === 255) continue;
    L[i] = (L[i] * a) / 255;
    L[i + 1] = (L[i + 1] * a) / 255;
    L[i + 2] = (L[i + 2] * a) / 255;
  }
  const T = tempBuffer(L.length);
  for (let pass = 0; pass < 2; pass++) {
    boxPass(L, T, height, width, width * 4, 4, r);
    boxPass(T, L, width, height, 4, width * 4, r);
  }
  for (let i = 0; i < L.length; i += 4) {
    const a = L[i + 3];
    if (a === 0 || a === 255) continue;
    L[i] = (L[i] * 255) / a;
    L[i + 1] = (L[i + 1] * 255) / a;
    L[i + 2] = (L[i + 2] * 255) / a;
  }
}

/** Moves the layer's red `dx, dy` px one way and its blue the other way (chromatic aberration). */
function splitChannels(L: Uint8ClampedArray, width: number, height: number, dx: number, dy: number) {
  const T = tempBuffer(L.length);
  T.set(L);
  const maxX = width - 1;
  const maxY = height - 1;
  for (let y = 0; y < height; y++) {
    const yr = y + dy < 0 ? 0 : y + dy > maxY ? maxY : y + dy;
    const yb = y - dy < 0 ? 0 : y - dy > maxY ? maxY : y - dy;
    for (let x = 0; x < width; x++) {
      const xr = x + dx < 0 ? 0 : x + dx > maxX ? maxX : x + dx;
      const xb = x - dx < 0 ? 0 : x - dx > maxX ? maxX : x - dx;
      const i = (y * width + x) * 4;
      const ir = (yr * width + xr) * 4;
      const ib = (yb * width + xb) * 4;
      const ar = T[ir + 3];
      const ag = T[i + 3];
      const ab = T[ib + 3];
      const a = ar > ag ? (ar > ab ? ar : ab) : ag > ab ? ag : ab;
      L[i + 3] = a;
      if (a === 0) continue;
      L[i] = (T[ir] * ar) / a;
      L[i + 1] = (T[i + 1] * ag) / a;
      L[i + 2] = (T[ib + 2] * ab) / a;
    }
  }
}

/** Repeatable noise in 0..1 for a pixel index. */
function noise(p: number) {
  let x = Math.imul(p ^ 0x9e3779b9, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

/** Blend functions on 0..255 channels: photo `s`, streak `l`. */
const BLEND: Record<BlendMode, (s: number, l: number) => number> = {
  normal: (_s, l) => l,
  screen: (s, l) => 255 - ((255 - s) * (255 - l)) / 255,
  add: (s, l) => (s + l > 255 ? 255 : s + l),
  lighten: (s, l) => (s > l ? s : l),
  overlay: (s, l) => (s < 128 ? (2 * s * l) / 255 : 255 - (2 * (255 - s) * (255 - l)) / 255),
  'soft-light': (s, l) => {
    const a = s / 255;
    const b = l / 255;
    const d = a <= 0.25 ? ((16 * a - 12) * a + 4) * a : Math.sqrt(a);
    return clamp(255 * (b <= 0.5 ? a - (1 - 2 * b) * a * (1 - a) : a + (2 * b - 1) * (d - a)), 0, 255);
  },
  multiply: (s, l) => (s * l) / 255,
};

/** One axis of streaks into the layer. */
function axisPass(
  src: PixelBuffer,
  width: number,
  height: number,
  e: EffectParams,
  layer: AxisLayer,
  L: Uint8ClampedArray,
  color: Color,
) {
  const mode = e.mode;
  const area: AffectedArea = layer.area;
  const horizontal = area === 'left' || area === 'right' || area === 'full';
  // "along" is the axis the streaks travel on, "across" is perpendicular to it.
  const along = horizontal ? width : height;
  const across = horizontal ? height : width;
  const strideAlong = horizontal ? 4 : width * 4;
  const strideAcross = horizontal ? width * 4 : 4;
  const maxC = across - 1;
  const maxA = along - 1;

  const base = clamp(layer.axis, 0, 1) * maxA;
  // Where the axis is at each position across the frame: a bow when curved, peaking at curveAt.
  const curve = clamp(e.curve, -1, 1);
  const peak = clamp(e.curveAt, 0.01, 0.99);
  const curved = curve !== 0;
  const axisAt = new Float32Array(across);
  let minAx = base;
  let maxAx = base;
  for (let c = 0; c < across; c++) {
    let pos = base;
    if (curved) {
      const t = c / Math.max(1, maxC);
      const u = t < peak ? t / peak : (1 - t) / (1 - peak);
      pos = clamp(base + curve * smooth(u) * along * 0.25, 0, maxA);
      if (pos < minAx) minAx = pos;
      if (pos > maxAx) maxAx = pos;
    }
    axisAt[c] = pos;
  }

  // The line of pixels the streaks are made from (linear interpolation between columns/rows).
  const line = new Float32Array(across * 3);
  if (mode !== 'mirror') {
    for (let c = 0; c < across; c++) {
      const samplePos = clamp(axisAt[c] + e.sampleOffset * along, 0, maxA);
      const s0 = Math.floor(samplePos);
      const s1 = Math.min(s0 + 1, maxA);
      const sf = samplePos - s0;
      const i0 = c * strideAcross + s0 * strideAlong;
      const i1 = c * strideAcross + s1 * strideAlong;
      for (let k = 0; k < 3; k++) line[c * 3 + k] = src[i0 + k] * (1 - sf) + src[i1 + k] * sf;
    }
  }

  const sideBefore = area === 'left' || area === 'top' || area === 'full';
  const sideAfter = area === 'right' || area === 'bottom' || area === 'full';
  const length = clamp(e.length, 0.05, 1);
  const blending = clamp(e.blending, 0, 1);
  const fade = clamp(e.fade, 0, 1);
  const tilt = mode === 'angle' ? Math.tan((clamp(e.angle, -75, 75) * Math.PI) / 180) : 0;
  const flare = mode === 'flare' ? clamp(e.flare, 0, 1) * 3 : 0;
  const waveAmp = mode === 'wave' ? clamp(e.wave, 0, 1) * across * 0.06 : 0;
  const centre = (across - 1) / 2;
  const out = color.out;

  // How far the streaks may reach from an axis at `axisPos`: its side of the frame, scaled by length.
  const regionFor = (axisPos: number) =>
    Math.max(1, area === 'full' ? Math.max(axisPos, maxA - axisPos) : sideBefore ? axisPos : maxA - axisPos);
  const baseLength = Math.max(1, length * regionFor(base));
  // A curved axis is checked pixel by pixel, so visit every row on its side(s).
  const lo = curved ? (sideBefore ? 0 : Math.ceil(minAx)) : Math.max(0, Math.ceil(sideBefore ? base - baseLength : base));
  const hi = curved ? (sideAfter ? maxA : Math.floor(maxAx)) : Math.min(maxA, Math.floor(sideAfter ? base + baseLength : base));

  // Per-streak-position values: once per row on a straight axis, per pixel on a curved one.
  let S = 0;
  let W = 0;
  let T = 0;
  let flareDiv = 1;
  let shift = 0;
  let m0 = 0;
  let m1 = 0;
  let mf = 0;
  const setup = (s: number, axisPos: number) => {
    const d = Math.abs(s);
    const regionLength = regionFor(axisPos);
    const lengthPx = Math.max(1, length * regionLength);
    W = weightAt(d, lengthPx, Math.min(blending * regionLength, lengthPx), fade);
    if (W <= 0) return false;
    S = s;
    T = d / lengthPx;
    flareDiv = 1 + flare * (d / regionLength);
    shift = waveAmp ? waveAmp * Math.sin((2 * Math.PI * d) / Math.max(8, regionLength * 0.25)) : 0;
    if (mode === 'mirror') {
      // The reflected position on the other side, pulled towards the axis with distance so it stretches.
      const ma = clamp(axisPos - s / (1 + (3 * d) / regionLength), 0, maxA);
      m0 = ma | 0;
      m1 = m0 < maxA ? m0 + 1 : m0;
      mf = ma - m0;
    }
    return true;
  };

  for (let a = lo; a <= hi; a++) {
    if (!curved && !setup(a - base, base)) continue;
    for (let c = 0; c < across; c++) {
      if (curved) {
        const s = a - axisAt[c];
        if ((s < 0 && !sideBefore) || (s > 0 && !sideAfter) || !setup(s, axisAt[c])) continue;
      }
      const idx = c * strideAcross + a * strideAlong;
      let r: number;
      let g: number;
      let b: number;
      if (mode === 'mirror') {
        const i0 = c * strideAcross + m0 * strideAlong;
        const i1 = c * strideAcross + m1 * strideAlong;
        r = src[i0] + (src[i1] - src[i0]) * mf;
        g = src[i0 + 1] + (src[i1 + 1] - src[i0 + 1]) * mf;
        b = src[i0 + 2] + (src[i1 + 2] - src[i0 + 2]) * mf;
      } else {
        let cp: number;
        if (mode === 'angle') cp = c + S * tilt;
        else if (mode === 'flare') cp = centre + (c - centre) / flareDiv;
        else cp = c + shift;
        cp = cp < 0 ? 0 : cp > maxC ? maxC : cp;
        const c0 = cp | 0;
        const c1 = c0 < maxC ? c0 + 1 : c0;
        const cf = cp - c0;
        const l0 = c0 * 3;
        const l1 = c1 * 3;
        r = line[l0] + (line[l1] - line[l0]) * cf;
        g = line[l0 + 1] + (line[l1 + 1] - line[l0 + 1]) * cf;
        b = line[l0 + 2] + (line[l1 + 2] - line[l0 + 2]) * cf;
      }
      color.apply(r, g, b, T);
      over(L, idx, out, W);
    }
  }
}

/** Radial zoom: the ring of pixels at `axis` × half-diagonal around the centre streaks outwards. */
function burstPass(src: PixelBuffer, width: number, height: number, e: EffectParams, L: Uint8ClampedArray, color: Color) {
  const cx = clamp(e.centerX, 0, 1) * (width - 1);
  const cy = clamp(e.centerY, 0, 1) * (height - 1);
  const maxR = Math.max(Math.hypot(cx, cy), Math.hypot(width - 1 - cx, cy), Math.hypot(cx, height - 1 - cy), Math.hypot(width - 1 - cx, height - 1 - cy));
  const r0 = clamp(e.axis, 0, 1) * (Math.hypot(width, height) / 2);
  if (r0 >= maxR) return;
  const ringR = clamp(r0 + e.sampleOffset * maxR, 0, maxR);
  const regionLength = Math.max(1, maxR - r0);
  const lengthPx = Math.max(1, clamp(e.length, 0.05, 1) * regionLength);
  const blendWidth = Math.min(clamp(e.blending, 0, 1) * regionLength, lengthPx);
  const fade = clamp(e.fade, 0, 1);
  const out = color.out;
  const maxX = width - 1;
  const maxY = height - 1;

  for (let y = 0; y < height; y++) {
    const dy = y - cy;
    for (let x = 0; x < width; x++) {
      const dx = x - cx;
      const r = Math.sqrt(dx * dx + dy * dy);
      const d = r - r0;
      if (d <= 0) continue;
      const w = weightAt(d, lengthPx, blendWidth, fade);
      if (w <= 0) continue;
      // Bilinear sample on the ring, on the ray from the centre through this pixel.
      const sx = clamp(cx + (dx / r) * ringR, 0, maxX);
      const sy = clamp(cy + (dy / r) * ringR, 0, maxY);
      const x0 = sx | 0;
      const y0 = sy | 0;
      const x1 = x0 < maxX ? x0 + 1 : x0;
      const y1 = y0 < maxY ? y0 + 1 : y0;
      const fx = sx - x0;
      const fy = sy - y0;
      const i00 = (y0 * width + x0) * 4;
      const i10 = (y0 * width + x1) * 4;
      const i01 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;
      const ch = (k: number) => {
        const top = src[i00 + k] + (src[i10 + k] - src[i00 + k]) * fx;
        const bot = src[i01 + k] + (src[i11 + k] - src[i01 + k]) * fx;
        return top + (bot - top) * fy;
      };
      color.apply(ch(0), ch(1), ch(2), d / lengthPx);
      over(L, (y * width + x) * 4, out, w);
    }
  }
}

/**
 * Applies the "energy" pixel-streak effect.
 *
 * Lines of pixels at each axis (or a ring, in burst mode) are sampled and smeared across the affected area,
 * producing light-trail streaks, which are then laid over the photo. The input must be tightly packed RGBA
 * (4 bytes per pixel). Returns a new buffer (or fills `out`, which may be `src`).
 */
export function applyEnergy(
  src: PixelBuffer,
  width: number,
  height: number,
  params: Partial<EffectParams>,
  out?: PixelBuffer,
  options: RenderOptions = {},
): PixelBuffer {
  const bytes = width * height * 4;
  if (src.length < bytes) {
    throw new Error(`Expected ${bytes} bytes of RGBA data, got ${src.length}`);
  }
  const mask = options.mask ?? null;
  if (mask && mask.length < width * height) {
    throw new Error(`Expected a ${width}x${height} mask, got ${mask.length} bytes`);
  }
  const dst: PixelBuffer = out ?? new Uint8ClampedArray(bytes);
  if (width < 2 || height < 2) {
    if (dst !== src) dst.set(src.subarray(0, bytes));
    return dst;
  }

  const e = normalizeEffect(params);
  const color = new Color(e);
  const L = layerBuffer(bytes);
  if (e.mode === 'burst') {
    burstPass(src, width, height, e, L, color);
  } else {
    axisPass(src, width, height, e, { area: e.area, axis: e.axis }, L, color);
    for (const extra of e.extraAxes) axisPass(src, width, height, e, extra, L, color);
  }

  // Texture: soften, then pull the red and blue apart across the streaks.
  const long = Math.max(width, height);
  const radius = Math.round(clamp(e.softness, 0, 1) * 0.015 * long);
  if (radius >= 1) soften(L, width, height, radius);
  const split = Math.round(clamp(e.rgbSplit, 0, 1) * 0.012 * long);
  if (split >= 1) {
    const across = e.mode === 'burst' ? 'both' : e.area === 'top' || e.area === 'bottom' ? 'x' : 'y';
    const k = across === 'both' ? Math.max(1, Math.round(split * 0.7)) : split;
    splitChannels(L, width, height, across === 'y' ? 0 : k, across === 'x' ? 0 : k);
  }

  // Lay the streaks over the photo (or hand back the streaks alone), keeping the protected subject.
  const opacity = clamp(e.opacity, 0, 1);
  const grain = clamp(e.grain, 0, 1) * 80;
  const mix = BLEND[e.blend];
  const normal = e.blend === 'normal';
  for (let p = 0, i = 0; i < bytes; p++, i += 4) {
    let a = (L[i + 3] / 255) * opacity;
    if (mask && a > 0) a *= 1 - mask[p] / 255;
    let lr = L[i];
    let lg = L[i + 1];
    let lb = L[i + 2];
    if (grain && a > 0) {
      // Clamped here: on the server dst is a Uint8Array, which wraps instead of clamping.
      const n = (noise(p) - 0.5) * grain;
      lr = clamp(lr + n, 0, 255);
      lg = clamp(lg + n, 0, 255);
      lb = clamp(lb + n, 0, 255);
    }
    if (options.layer) {
      dst[i] = lr;
      dst[i + 1] = lg;
      dst[i + 2] = lb;
      dst[i + 3] = a * 255;
    } else if (a <= 0) {
      if (dst !== src) {
        dst[i] = src[i];
        dst[i + 1] = src[i + 1];
        dst[i + 2] = src[i + 2];
        dst[i + 3] = src[i + 3];
      }
    } else {
      const sr = src[i];
      const sg = src[i + 1];
      const sb = src[i + 2];
      if (!normal) {
        lr = mix(sr, lr);
        lg = mix(sg, lg);
        lb = mix(sb, lb);
      }
      dst[i] = sr + (lr - sr) * a;
      dst[i + 1] = sg + (lg - sg) * a;
      dst[i + 2] = sb + (lb - sb) * a;
      dst[i + 3] = src[i + 3];
    }
  }
  return dst;
}
