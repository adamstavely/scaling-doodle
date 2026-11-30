import { canvasSize, paddingFor, type AspectSetting, type EffectParams } from '@energy-studio/core';
import { zipSync } from 'fflate';
import { toRaw } from 'vue';
import { detectSubject, renderImage, uploadImage } from './api';
import { cancellable } from './export';
import { downloadBlob, renderImageLocally } from './render';
import { state, type SourceImage } from './state';

export type BatchFormat = 'png' | 'jpeg' | 'webp';

export interface BatchOptions {
  files: File[];
  format: BatchFormat;
  /** Find and protect the subject in each image (needs the server). */
  protect: boolean;
  /** Render on the server at full resolution; otherwise in the browser. */
  server: boolean;
}

const EXT: Record<BatchFormat, string> = { png: 'png', jpeg: 'jpg', webp: 'webp' };

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Centre of the white part of a subject mask, as fractions of the image; null if it is empty. */
async function centreOf(maskBlob: Blob): Promise<{ x: number; y: number } | null> {
  const bitmap = await createImageBitmap(maskBlob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let n = 0;
  let sx = 0;
  let sy = 0;
  for (let y = 0; y < canvas.height; y++)
    for (let x = 0; x < canvas.width; x++)
      if (data[(y * canvas.width + x) * 4] > 127) {
        n++;
        sx += x;
        sy += y;
      }
  return n ? { x: sx / n / canvas.width, y: sy / n / canvas.height } : null;
}

/** One image with the current look: on the server (with its subject protected, if asked), else in the browser. */
async function renderOne(file: File, src: SourceImage, opts: BatchOptions, effect: EffectParams, base: AspectSetting) {
  const aspect: AspectSetting = { ...base, focusX: 0.5, focusY: 0.5 };
  if (opts.server) {
    const uploaded = await uploadImage(file, file.name);
    let mask: string | undefined;
    if (opts.protect) {
      const matte = await detectSubject(uploaded.id);
      mask = await dataUrl(matte);
      // Centre each crop on the subject, measured on the photo and converted to the extended canvas.
      const centre = await centreOf(matte);
      if (centre) {
        const pad = paddingFor(aspect, src);
        const size = canvasSize(aspect, src);
        aspect.focusX = (pad.left + centre.x * src.width) / size.width;
        aspect.focusY = (pad.top + centre.y * src.height) / size.height;
      }
    }
    return renderImage({ imageId: uploaded.id, effect, aspect, mask, format: opts.format });
  }
  return renderImageLocally({ src, aspect, effect, mask: null, type: `image/${opts.format}` });
}

/** Applies the current look to every file and downloads the results as one zip. */
export async function runBatch(opts: BatchOptions) {
  const signal = cancellable();
  const effect = structuredClone(toRaw(state.effect));
  const aspect = structuredClone(toRaw(state.aspect));
  const files: Record<string, Uint8Array> = {};
  const failed: string[] = [];
  const used = new Set<string>();

  for (const [i, file] of opts.files.entries()) {
    if (signal.aborted) throw new DOMException('Batch cancelled', 'AbortError');
    state.busy = `Rendering ${i + 1} of ${opts.files.length}`;
    state.progress = i / opts.files.length;
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const src: SourceImage = { bitmap, width: bitmap.width, height: bitmap.height, name: file.name };
      const blob = await renderOne(file, src, opts, effect, aspect);
      const stem = file.name.replace(/\.[^.]+$/, '') || 'image';
      let name = `${stem}-energy.${EXT[opts.format]}`;
      for (let n = 2; used.has(name); n++) name = `${stem}-energy-${n}.${EXT[opts.format]}`;
      used.add(name);
      files[name] = new Uint8Array(await blob.arrayBuffer());
    } catch (e) {
      console.warn(`Batch: ${file.name} failed`, e);
      failed.push(file.name);
    } finally {
      bitmap?.close();
    }
  }
  state.progress = 1;

  if (!Object.keys(files).length) throw new Error('None of the images could be rendered.');
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  // Images are already compressed: store them rather than deflating again.
  downloadBlob(new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' }), `energy-studio-batch-${stamp}.zip`);
  if (failed.length) {
    throw new Error(`${failed.length} of ${opts.files.length} could not be rendered and were left out: ${failed.join(', ')}`);
  }
}
