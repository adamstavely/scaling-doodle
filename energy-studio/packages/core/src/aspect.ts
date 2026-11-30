import { AspectPreset, AspectSetting, CanvasExtend, Size } from './types';

export const ASPECT_RATIOS: Record<Exclude<AspectPreset, 'original' | 'custom'>, number> = {
  '16:9': 16 / 9,
  '4:5': 4 / 5,
  '9:16': 9 / 16,
  '1:1': 1,
};

export const DEFAULT_ASPECT: AspectSetting = { preset: '16:9', customWidth: 1200, customHeight: 628 };

export const DEFAULT_EXTEND: CanvasExtend = { top: 0, right: 0, bottom: 0, left: 0, fill: 'edge', color: '#000000' };

const unit = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/** The margin added around the photo, in source pixels. */
export function paddingFor(aspect: AspectSetting, source: Size) {
  const e = aspect.extend;
  return {
    top: Math.round(unit(e?.top) * source.height),
    right: Math.round(unit(e?.right) * source.width),
    bottom: Math.round(unit(e?.bottom) * source.height),
    left: Math.round(unit(e?.left) * source.width),
  };
}

/** The photo plus its margin: what the aspect ratio crops from. Crops are in this canvas's coordinates. */
export function canvasSize(aspect: AspectSetting, source: Size): Size {
  const pad = paddingFor(aspect, source);
  return { width: source.width + pad.left + pad.right, height: source.height + pad.top + pad.bottom };
}

/** Width / height ratio the output should have. */
export function resolveAspectRatio(aspect: AspectSetting, source: Size): number {
  switch (aspect.preset) {
    case 'original': {
      const canvas = canvasSize(aspect, source);
      return canvas.width / canvas.height;
    }
    case 'custom': {
      const w = Math.max(1, aspect.customWidth || 1);
      const h = Math.max(1, aspect.customHeight || 1);
      return w / h;
    }
    default:
      return ASPECT_RATIOS[aspect.preset];
  }
}

/**
 * Crop of the source that fills `ratio` (like CSS object-fit: cover), centred on the focus point (fractions of the
 * source, default the middle) as far as the image allows.
 */
export function coverCrop(
  source: Size,
  ratio: number,
  focusX = 0.5,
  focusY = 0.5,
): { sx: number; sy: number; sw: number; sh: number } {
  const place = (focus: number, full: number, part: number) =>
    Math.round(Math.min(full - part, Math.max(0, focus * full - part / 2)));
  const srcRatio = source.width / source.height;
  if (srcRatio > ratio) {
    const sw = Math.round(source.height * ratio);
    return { sx: place(focusX, source.width, sw), sy: 0, sw, sh: source.height };
  }
  const sh = Math.round(source.width / ratio);
  return { sx: 0, sy: place(focusY, source.height, sh), sw: source.width, sh };
}

/**
 * The crop for an aspect setting, honoring its focus point, in the coordinates of the extended canvas (see
 * canvasSize; the photo sits at paddingFor's left and top).
 */
export function cropFor(aspect: AspectSetting, source: Size) {
  return coverCrop(canvasSize(aspect, source), resolveAspectRatio(aspect, source), aspect.focusX ?? 0.5, aspect.focusY ?? 0.5);
}

/**
 * Output pixel size for a ratio, bounded by `maxLongEdge` and never upscaling past the crop.
 * For a custom preset the exact requested size is honoured (within the bound).
 */
export function outputSize(aspect: AspectSetting, source: Size, maxLongEdge: number): Size {
  const ratio = resolveAspectRatio(aspect, source);
  const crop = coverCrop(canvasSize(aspect, source), ratio);
  let width: number;
  let height: number;
  if (aspect.preset === 'custom') {
    width = Math.max(1, Math.round(aspect.customWidth));
    height = Math.max(1, Math.round(aspect.customHeight));
  } else {
    width = crop.sw;
    height = crop.sh;
  }
  const scale = Math.min(1, maxLongEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
