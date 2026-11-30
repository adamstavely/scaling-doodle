import {
  applyEnergy,
  cropFor,
  outputSize,
  paddingFor,
  paramsAtTime,
  type AspectSetting,
  type EffectParams,
  type MotionParams,
  type RenderOptions,
} from '@energy-studio/core';
import type { SourceImage } from './state';

function canvas2d(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D is not available');
  return { canvas, ctx };
}

/**
 * Draws the photo with its canvas margin, in the extended canvas's coordinates (see canvasSize in core): the photo
 * at the margin's left and top, the margin stretched from its edges, mirrored, or a flat color.
 */
function drawExtended(ctx: CanvasRenderingContext2D, src: SourceImage, aspect: AspectSetting) {
  const pad = paddingFor(aspect, src);
  const { width: w, height: h, bitmap } = src;
  const fill = aspect.extend?.fill ?? 'edge';
  const padded = pad.top || pad.right || pad.bottom || pad.left;
  if (padded && fill === 'color') {
    ctx.fillStyle = aspect.extend?.color ?? '#000000';
    ctx.fillRect(0, 0, pad.left + w + pad.right, pad.top + h + pad.bottom);
  } else if (padded) {
    // Eight tiles around the photo: -1 is the margin before it, 0 the photo's own span, 1 the margin after it.
    const xs = [-1, 0, 1] as const;
    const span = (i: -1 | 0 | 1, before: number, size: number, after: number) =>
      i < 0 ? [0, before] : i === 0 ? [before, size] : [before + size, after];
    for (const i of xs)
      for (const j of xs) {
        if (!i && !j) continue;
        const [dx, dw] = span(i, pad.left, w, pad.right);
        const [dy, dh] = span(j, pad.top, h, pad.bottom);
        if (dw <= 0 || dh <= 0) continue;
        if (fill === 'edge') {
          // The photo's outermost row, column or corner pixel, stretched across the margin.
          const sx = i < 0 ? 0 : i > 0 ? w - 1 : 0;
          const sy = j < 0 ? 0 : j > 0 ? h - 1 : 0;
          ctx.drawImage(bitmap, sx, sy, i ? 1 : w, j ? 1 : h, dx, dy, dw, dh);
        } else {
          // A reflected copy of the photo, flipped about the edge it touches.
          ctx.save();
          ctx.beginPath();
          ctx.rect(dx, dy, dw, dh);
          ctx.clip();
          const cx = i < 0 ? pad.left : pad.left + w;
          const cy = j < 0 ? pad.top : pad.top + h;
          ctx.translate(i ? 2 * cx : 0, j ? 2 * cy : 0);
          ctx.scale(i ? -1 : 1, j ? -1 : 1);
          ctx.drawImage(bitmap, pad.left, pad.top, w, h);
          ctx.restore();
        }
      }
  }
  ctx.drawImage(bitmap, pad.left, pad.top, w, h);
}

/** Maps the extended canvas onto an output of `width` × `height`, so drawing there lands in the crop. */
function frameTransform(ctx: CanvasRenderingContext2D, src: SourceImage, aspect: AspectSetting, width: number, height: number) {
  const crop = cropFor(aspect, src);
  const kx = width / crop.sw;
  const ky = height / crop.sh;
  ctx.setTransform(kx, 0, 0, ky, -crop.sx * kx, -crop.sy * ky);
}

/** The cropped, scaled source pixels the effect is applied to. */
export function prepareBase(src: SourceImage, aspect: AspectSetting, maxLongEdge: number, even = false): ImageData {
  const size = outputSize(aspect, src, maxLongEdge);
  if (even) {
    // Video encoders want even dimensions.
    size.width = Math.max(2, size.width - (size.width % 2));
    size.height = Math.max(2, size.height - (size.height % 2));
  }
  const { ctx } = canvas2d(size.width, size.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  frameTransform(ctx, src, aspect, size.width, size.height);
  drawExtended(ctx, src, aspect);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return ctx.getImageData(0, 0, size.width, size.height);
}

/**
 * The protect mask cropped and scaled exactly like `prepareBase`, one byte per output pixel. `maskCanvas` covers the
 * whole source.
 */
export function maskForBase(
  maskCanvas: HTMLCanvasElement | null,
  src: SourceImage,
  aspect: AspectSetting,
  width: number,
  height: number,
): Uint8Array | null {
  if (!maskCanvas) return null;
  const pad = paddingFor(aspect, src);
  const { ctx } = canvas2d(width, height);
  // The margin is never protected.
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  frameTransform(ctx, src, aspect, width, height);
  ctx.drawImage(maskCanvas, pad.left, pad.top, src.width, src.height);
  const data = ctx.getImageData(0, 0, width, height).data;
  const out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i++) out[i] = data[i * 4];
  return out;
}

/** Applies the effect from `base` into `out` (same dimensions). */
export function renderInto(base: ImageData, params: EffectParams, out: ImageData, options?: RenderOptions) {
  applyEnergy(base.data, base.width, base.height, params, out.data, options);
}

/** Encodes a canvas; `type` is a MIME type such as image/png. */
export function toBlob(canvas: HTMLCanvasElement, type = 'image/png', quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(`Could not encode ${type}`))), type, quality),
  );
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Full-resolution render in the browser, used when the API is unavailable. */
export async function renderImageLocally(opts: {
  src: SourceImage;
  aspect: AspectSetting;
  effect: EffectParams;
  mask: HTMLCanvasElement | null;
  layer?: boolean;
  type?: string;
  maxLongEdge?: number;
}): Promise<Blob> {
  const base = prepareBase(opts.src, opts.aspect, opts.maxLongEdge ?? 4096);
  const { canvas, ctx } = canvas2d(base.width, base.height);
  const out = ctx.createImageData(base.width, base.height);
  const mask = maskForBase(opts.mask, opts.src, opts.aspect, base.width, base.height);
  renderInto(base, opts.effect, out, { mask, layer: opts.layer });
  ctx.putImageData(out, 0, 0);
  return toBlob(canvas, opts.type ?? 'image/png');
}

const VIDEO_TYPES = [
  'video/mp4;codecs=avc1.640028',
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
];

export function supportedVideoType(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  return VIDEO_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
}

/**
 * Records the animated effect in real time with MediaRecorder.
 * Returns the video and the file extension that matches its container.
 */
export async function recordVideo(opts: {
  src: SourceImage;
  aspect: AspectSetting;
  effect: EffectParams;
  motion: MotionParams;
  mask: HTMLCanvasElement | null;
  seconds: number;
  longEdge: number;
  fps?: number;
  onProgress?: (fraction: number) => void;
  /** Stops the recording early; the promise then rejects with an AbortError. */
  signal?: AbortSignal;
}): Promise<{ blob: Blob; ext: string }> {
  const mimeType = supportedVideoType();
  if (!mimeType) throw new Error('This browser cannot record video. Try Chrome, Edge, Firefox or Safari 14.1+.');
  const fps = opts.fps ?? 30;
  const base = prepareBase(opts.src, opts.aspect, opts.longEdge, true);
  const { canvas, ctx } = canvas2d(base.width, base.height);
  const out = ctx.createImageData(base.width, base.height);
  const mask = maskForBase(opts.mask, opts.src, opts.aspect, base.width, base.height);

  renderInto(base, paramsAtTime(opts.effect, opts.motion, 0), out, { mask });
  ctx.putImageData(out, 0, 0);

  const stream = canvas.captureStream(fps);
  const pixels = base.width * base.height;
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: Math.round(pixels * fps * 0.25) });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise<void>((resolve) => (recorder.onstop = () => resolve()));
  recorder.start(250);

  let aborted = false;
  await new Promise<void>((resolve) => {
    const start = performance.now();
    const tick = (now: number) => {
      const t = (now - start) / 1000;
      if (opts.signal?.aborted) aborted = true;
      if (t >= opts.seconds || aborted) {
        resolve();
        return;
      }
      renderInto(base, paramsAtTime(opts.effect, opts.motion, t), out, { mask });
      ctx.putImageData(out, 0, 0);
      opts.onProgress?.(t / opts.seconds);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  recorder.stop();
  await stopped;
  stream.getTracks().forEach((t) => t.stop());
  if (aborted) throw new DOMException('Recording cancelled', 'AbortError');
  const type = mimeType.split(';')[0];
  return { blob: new Blob(chunks, { type }), ext: type === 'video/mp4' ? 'mp4' : 'webm' };
}

/** A generated demo picture so the studio can be tried without an upload. */
export async function makeSampleImage(): Promise<Blob> {
  const w = 1800;
  const h = 1200;
  const { canvas, ctx } = canvas2d(w, h);

  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#1b10f0');
  sky.addColorStop(0.55, '#2c22ff');
  sky.addColorStop(1, '#090540');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // Horizon of colored bands to give the streaks varied color.
  const bands = ['#0d0838', '#f4f1ff', '#3d2cff', '#120a4a', '#c24dff', '#6b5cff', '#05031c', '#9ad0ff', '#1f15b8'];
  let y = h * 0.42;
  bands.forEach((color, i) => {
    const bh = 18 + ((i * 37) % 60);
    ctx.fillStyle = color;
    ctx.fillRect(0, y, w, bh);
    y += bh + 6;
  });

  // Glowing orb.
  const orb = ctx.createRadialGradient(w * 0.72, h * 0.38, 10, w * 0.72, h * 0.38, 330);
  orb.addColorStop(0, 'rgba(255,255,255,0.95)');
  orb.addColorStop(0.25, 'rgba(170,150,255,0.8)');
  orb.addColorStop(1, 'rgba(40,20,255,0)');
  ctx.fillStyle = orb;
  ctx.beginPath();
  ctx.arc(w * 0.72, h * 0.38, 330, 0, Math.PI * 2);
  ctx.fill();

  // Dark monolith silhouette on the right.
  ctx.fillStyle = '#05031a';
  ctx.beginPath();
  ctx.moveTo(w * 0.8, h);
  ctx.lineTo(w * 0.83, h * 0.3);
  ctx.lineTo(w * 0.9, h * 0.22);
  ctx.lineTo(w * 0.95, h * 0.34);
  ctx.lineTo(w * 0.97, h);
  ctx.closePath();
  ctx.fill();

  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create sample'))), 'image/png'),
  );
}
