import { recordEdit } from './edit-order.ts';
import { paddedIndex } from './uv-padding.ts';
import type { UvPadding } from './uv-padding.ts';
export type MaterialMode = 'color' | 'material';
export type MapKind = 'diffuse' | 'spec' | 'glow';
export const MAPS: MapKind[] = ['diffuse', 'spec', 'glow'];
export type Pixels = {
  placeholder?: boolean;
  width: number;
  height: number;
  data: Uint8ClampedArray;
};
export type ColorAdjustments = Readonly<{
  brightness: number;
  contrast: number;
  saturation: number;
}>;
export const neutralColors: ColorAdjustments = { brightness: 0, contrast: 0, saturation: 0 };
export type Processing = {
  enabled: boolean;
  texels: number;
  dither: number;
  levels: number;
  colors?: ColorAdjustments;
};
export const defaults: Processing = {
  enabled: true,
  texels: 4,
  dither: 0.3,
  levels: 256
};
export const bayer = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21];
export function gridSize(width: number, height: number, texels: number) {
  return [Math.max(1, Math.floor(width / Math.max(1, texels))), Math.max(1, Math.floor(height / Math.max(1, texels)))];
}
// Rows are Bayer cells, columns are source bytes. Both CPU processing and the
// live GPU display use these exact bytes, avoiding quantization-boundary drift.
// Diffuse is quantized in its encoded sRGB values; masks in linear intensity.
export function quantizationTable(settings?: Pick<Processing, 'enabled' | 'levels' | 'dither'>, colors?: ColorAdjustments) {
  const steps = settings?.enabled ? Math.max(1, Math.min(255, Math.round(settings.levels) - 1)) : 255;
  const strength = settings?.enabled ? Math.max(0, Math.min(1, settings.dither)) : 0;
  // Contrast pivots around middle gray. Brightness blends toward white or black.
  const brightness = (colors?.brightness ?? 0) / 100;
  const contrast = 1 + (colors?.contrast ?? 0) / 100;
  const curve = new Uint8Array(256);
  for (let value = 0; value < 256; value++) {
    const contrasted = Math.min(255, Math.max(0, (value - 127.5) * contrast + 127.5));
    curve[value] = Math.round(contrasted * (1 - Math.abs(brightness)) + Math.max(0, brightness) * 255);
  }
  const table = new Uint8Array(256 * 64);
  for (let cell = 0; cell < 64; cell++) {
    const offset = ((bayer[cell] + .5) / 64 - .5) * strength;
    for (let value = 0; value < 256; value++) {
      const level = Math.max(0, Math.min(steps, Math.floor(curve[value] * steps / 255 + offset + .5)));
      table[cell * 256 + value] = Math.round(level * 255 / steps);
    }
  }
  return table;
}
export function processMap(source: Pixels, width: number, height: number, settings: Processing, padding?: UvPadding, kind: MapKind = 'diffuse'): Pixels {
  const adjustments = kind === 'diffuse' ? settings.colors : undefined;
  if (!settings.enabled && !adjustments) return {
    ...source,
    data: source.data.slice()
  };
  // At 1:1, each map keeps its own resolution, even when masks differ from Diffuse.
  const [w, h] = !settings.enabled || settings.texels === 1
    ? [source.width, source.height]
    : gridSize(width, height, settings.texels);
  const data = new Uint8ClampedArray(w * h * 4);
  const colors = quantizationTable(settings, adjustments);
  const saturation = adjustments?.saturation ?? 0;
  const rx = Math.ceil(source.width / w),
    ry = Math.ceil(source.height / h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = Math.min(source.width - 1, Math.floor((x + 0.5) / w * source.width));
    const sy = Math.min(source.height - 1, Math.floor((y + 0.5) / h * source.height));
    const pixel = sy * source.width + sx;
    const src = (padding ? paddedIndex(padding, pixel, rx, ry) : pixel) * 4,
      dst = (y * w + x) * 4;
    const cell = ((y & 7) * 8 + (x & 7)) * 256;
    // Match the integer sRGB luma and rounding in the live paint shader.
    const gray = saturation
      ? Math.round((source.data[src] * 2126 + source.data[src + 1] * 7152 + source.data[src + 2] * 722) / 10000)
      : 0;
    for (let c = 0; c < 3; c++) {
      const value = source.data[src + c];
      const channel = saturation ? Math.max(0, Math.min(255, Math.round(value + (value - gray) * saturation / 100))) : value;
      data[dst + c] = colors[cell + channel];
    }
    data[dst + 3] = source.data[src + 3];
  }
  return {
    width: w,
    height: h,
    data
  };
}
export function canvasOf(p: Pixels, target = document.createElement('canvas')) {
  target.width = p.width;
  target.height = p.height;
  target.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(p.data), p.width, p.height), 0, 0);
  return target;
}
export function pixelsOf(c: HTMLCanvasElement): Pixels {
  return {
    width: c.width,
    height: c.height,
    data: c.getContext('2d', {
      willReadFrequently: true
    })!.getImageData(0, 0, c.width, c.height).data
  };
}
const defaultMapSize = 512;
const defaultMapValue = (kind: MapKind) => kind === 'diffuse' ? 212 : 0;

// Old files stored the initial fill as pixels without recording whether a
// texture was supplied. Only consider an exact match to the original canvas.
export function isDefaultFill(map: Pixels, kind: MapKind) {
  if (map.width !== defaultMapSize || map.height !== defaultMapSize) return false;
  const value = defaultMapValue(kind);
  const { data } = map;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] !== value || data[i + 1] !== value || data[i + 2] !== value || data[i + 3] !== 255) return false;
  }
  return true;
}

export function blankMap(kind: MapKind, w = defaultMapSize, h = defaultMapSize): Pixels {
  const data = new Uint8ClampedArray(w * h * 4),
    value = defaultMapValue(kind);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i + 1] = data[i + 2] = value;
    data[i + 3] = 255;
  }
  return {
    width: w,
    height: h,
    data
  };
}
export async function readMap(file: File, kind: MapKind): Promise<Pixels> {
  if (!/\.(png|jpe?g)$/i.test(file.name)) throw new Error('Choose a PNG or JPEG.');
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width > 4096 || bitmap.height > 4096) throw new Error('Maximum map size: 4096 × 4096. Resize the image before importing.');
    const c = document.createElement('canvas');
    c.width = bitmap.width;
    c.height = bitmap.height;
    c.getContext('2d')!.drawImage(bitmap, 0, 0);
    const p = pixelsOf(c);
    if (kind !== 'diffuse') for (let i = 0; i < p.data.length; i += 4) {
      const l = Math.round(p.data[i] * .2126 + p.data[i + 1] * .7152 + p.data[i + 2] * .0722);
      p.data[i] = p.data[i + 1] = p.data[i + 2] = l;
      p.data[i + 3] = 255;
    }
    return p;
  } finally {
    bitmap.close();
  }
}
export type Change = {
  kind: MapKind;
  before: Pixels;
  after: Pixels;
  label: string;
};
export class History {
  past: Change[] = [];
  future: Change[] = [];
  push(change: Change) {
    this.past.push(recordEdit(change));
    this.future = [];
    while (this.past.length > 30 || this.past.length > 1 && this.bytes() > 128 * 1024 * 1024) this.past.shift();
  }
  bytes() {
    return this.past.reduce((n, x) => n + x.before.data.byteLength + x.after.data.byteLength, 0);
  }
  // In Color only, leave edits on the hidden maps in their original stack.
  private move(from: Change[], to: Change[], kind?: MapKind) {
    let i = from.length - 1;
    while (i >= 0 && kind && from[i].kind !== kind) i--;
    if (i < 0) return;
    const [change] = from.splice(i, 1);
    to.push(recordEdit(change));
    return change;
  }
  undo(kind?: MapKind) {
    return this.move(this.past, this.future, kind);
  }
  redo(kind?: MapKind) {
    return this.move(this.future, this.past, kind);
  }
  clear() {
    this.past = [];
    this.future = [];
  }
}
export function copyPixels(p: Pixels): Pixels {
  return {
    ...p,
    data: p.data.slice()
  };
}
