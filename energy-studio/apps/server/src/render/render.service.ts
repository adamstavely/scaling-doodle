import { BadRequestException, Injectable } from '@nestjs/common';
import { applyEnergy, cropFor, outputSize, paddingFor, paramsAtTime, type EffectParams } from '@energy-studio/core';
import sharp, { type Sharp } from 'sharp';
import { config } from '../config';
import { ImagesService } from '../images/images.service';
import { AnimationDto, LookDto, RenderDto } from './dto/render.dto';

export interface RenderResult {
  buffer: Buffer;
  mime: string;
  width: number;
  height: number;
}

/** Most pixels (width × height × frames) one animation may hold in memory. */
const MAX_ANIMATION_PIXELS = 60_000_000;

/** Full-resolution renders using the same effect code as the browser preview. */
@Injectable()
export class RenderService {
  constructor(private readonly images: ImagesService) {}

  /** The cropped, scaled source pixels (RGBA) and the protect mask at the same size. */
  private async prepare(dto: LookDto, maxLongEdge: number) {
    const { info, path } = await this.images.get(dto.imageId);
    const source = { width: info.width, height: info.height };
    const crop = cropFor(dto.aspect, source);
    const size = outputSize(dto.aspect, source, Math.min(maxLongEdge, config.maxRenderEdge));
    const pad = paddingFor(dto.aspect, source);
    const frame = { source, crop, size, pad };
    const fill = dto.aspect.extend?.fill ?? 'edge';

    // autoOrient first so the crop is taken in display orientation, matching the browser.
    const data = await this.framed(sharp(path).autoOrient().ensureAlpha(), frame, {
      extendWith: fill === 'color' ? 'background' : fill === 'mirror' ? 'mirror' : 'copy',
      background: dto.aspect.extend?.color ?? '#000000',
    });

    let mask: Uint8Array | null = null;
    if (dto.mask) {
      const png = Buffer.from(dto.mask.slice(dto.mask.indexOf(',') + 1), 'base64');
      try {
        // The mask is drawn over the whole source; the margin is never protected.
        const bytes = await this.framed(sharp(png).flatten({ background: '#000' }).toColourspace('b-w'), frame, {
          extendWith: 'background',
          background: '#000000',
        });
        mask = new Uint8Array(bytes.buffer, bytes.byteOffset, size.width * size.height);
      } catch {
        throw new BadRequestException('The mask is not a readable PNG');
      }
    }
    return { data, width: size.width, height: size.height, mask };
  }

  /**
   * Scales a picture of the whole source to the output's scale, adds the canvas margin, and cuts out the crop, so
   * the margin is made at output resolution rather than at the source's.
   */
  private async framed(
    input: Sharp,
    frame: {
      source: { width: number; height: number };
      crop: { sx: number; sy: number; sw: number; sh: number };
      size: { width: number; height: number };
      pad: { top: number; right: number; bottom: number; left: number };
    },
    margin: { extendWith: 'background' | 'copy' | 'mirror'; background: string },
  ): Promise<Buffer> {
    const { source, crop, size, pad } = frame;
    const kx = size.width / crop.sw;
    const ky = size.height / crop.sh;
    let img = input.resize(Math.max(1, Math.round(source.width * kx)), Math.max(1, Math.round(source.height * ky)), {
      fit: 'fill',
    });
    if (pad.top || pad.right || pad.bottom || pad.left) {
      img = img.extend({
        top: Math.round(pad.top * ky),
        right: Math.round(pad.right * kx),
        bottom: Math.round(pad.bottom * ky),
        left: Math.round(pad.left * kx),
        ...margin,
      });
    }
    const scaled = await img.raw().toBuffer({ resolveWithObject: true });
    const { width, height, channels } = scaled.info;
    const left = Math.min(Math.round(crop.sx * kx), width - 1);
    const top = Math.min(Math.round(crop.sy * ky), height - 1);
    const cut = sharp(scaled.data, { raw: { width, height, channels } });
    // sharp writes a one-channel raw input back out as RGB unless told to keep it greyscale.
    if (channels === 1) cut.toColourspace('b-w');
    return cut
      .extract({
        left,
        top,
        width: Math.max(1, Math.min(Math.round(crop.sw * kx), width - left)),
        height: Math.max(1, Math.min(Math.round(crop.sh * ky), height - top)),
      })
      .resize(size.width, size.height, { fit: 'fill' })
      .raw()
      .toBuffer();
  }

  async render(dto: RenderDto): Promise<RenderResult> {
    const format = dto.format ?? 'png';
    if (dto.layer && format === 'jpeg') throw new BadRequestException('A streak layer needs PNG or WebP (JPEG has no transparency)');
    const base = await this.prepare(dto, dto.maxLongEdge ?? config.maxRenderEdge);
    const effect = dto.motion && dto.time !== undefined ? paramsAtTime(dto.effect as EffectParams, dto.motion, dto.time) : dto.effect;
    applyEnergy(base.data, base.width, base.height, effect as EffectParams, base.data, { mask: base.mask, layer: dto.layer });

    const image = sharp(base.data, { raw: { width: base.width, height: base.height, channels: 4 } });
    const buffer =
      format === 'jpeg'
        ? await image.flatten({ background: '#000' }).jpeg({ quality: 92, mozjpeg: true }).toBuffer()
        : format === 'webp'
          ? await image.webp({ quality: 92, alphaQuality: 100 }).toBuffer()
          : await image.png({ compressionLevel: 6 }).toBuffer();

    return { buffer, mime: `image/${format}`, width: base.width, height: base.height };
  }

  /** A looping animated GIF or WebP, rendered frame by frame (frame-exact, unlike in-browser recording). */
  async animate(dto: AnimationDto): Promise<RenderResult> {
    const fps = dto.fps ?? 15;
    const frames = Math.max(1, Math.round(dto.seconds * fps));
    const base = await this.prepare(dto, dto.maxLongEdge ?? 720);
    if (base.width * base.height * frames > MAX_ANIMATION_PIXELS) {
      throw new BadRequestException(
        `That animation is too large (${frames} frames at ${base.width}×${base.height}). Use a smaller size, fewer seconds or a lower frame rate.`,
      );
    }
    const frameBytes = base.width * base.height * 4;
    const strip = Buffer.alloc(frameBytes * frames);
    for (let f = 0; f < frames; f++) {
      const params = paramsAtTime(dto.effect as EffectParams, dto.motion, f / fps);
      applyEnergy(base.data, base.width, base.height, params, strip.subarray(f * frameBytes, (f + 1) * frameBytes), {
        mask: base.mask,
      });
    }
    const delay = Array.from({ length: frames }, () => Math.round(1000 / fps));
    const image = sharp(strip, {
      raw: { width: base.width, height: base.height * frames, channels: 4, pageHeight: base.height },
    });
    const buffer =
      dto.format === 'gif'
        ? await image.gif({ loop: 0, delay, effort: 2, dither: 0.5 }).toBuffer()
        : await image.webp({ loop: 0, delay, quality: 82 }).toBuffer();
    return { buffer, mime: `image/${dto.format}`, width: base.width, height: base.height };
  }
}
