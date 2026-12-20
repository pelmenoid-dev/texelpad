import { zipSync, strToU8 } from 'three/addons/libs/fflate.module.js';
import { canvasOf, MAPS } from './maps';
import type { MapKind } from './maps';
import type { Studio } from './studio';
import type { PaintObject } from './paint-object';

async function objectFiles(studio: Studio, item: PaintObject, processed: boolean) {
  const files: Record<string, Uint8Array> = {};
  const maps = processed ? item.processed : item.maps;
  const full = studio.materialMode === 'material';
  const kinds: MapKind[] = full ? MAPS : ['diffuse'];
  for (const kind of kinds) {
    const c = canvasOf(processed ? maps[kind] : item.sourceForExport(kind));
    const blob = await new Promise<Blob>((resolve, reject) => c.toBlob(b => b ? resolve(b) : reject(Error('Could not create the PNG.')), 'image/png'));
    files[`${kind}.png`] = new Uint8Array(await blob.arrayBuffer());
  }
  files['material.json'] = strToU8(JSON.stringify({
    version: 3,
    model: item.modelName,
    materialMode: studio.materialMode,
    export: processed ? 'processed' : 'original',
    processing: item.processing,
    sourceSizes: Object.fromEntries(kinds.map(k => [k, [item.maps[k].width, item.maps[k].height]])),
    exportSizes: Object.fromEntries(kinds.map(k => [k, [maps[k].width, maps[k].height]])),
    ...(full && {
      specularStrength: studio.specStrength,
      glowStrength: studio.glowStrength,
      shininess: 65,
      glowColor: 'diffuse RGB multiplied by glow mask'
    }),
    colorSpace: Object.fromEntries(kinds.map(k => [k, k === 'diffuse' ? 'sRGB' : 'linear intensity'])),
    sampling: 'nearest, clamp, no mipmaps',
    uvPadding: 'Colors and alpha extended into unused UV gutters for the selected grid. Island contents and editable source buffers are unchanged.',
    dither: {
      pattern: 'Bayer 8x8',
      stage: 'before-lighting',
      maps: kinds,
      coordinates: 'shared texture grid, top-left origin',
      levels: 'per RGB channel, including black and white; nearest rounding with centered Bayer thresholds',
      bakedIntoTextures: processed && item.processing.enabled,
      alpha: 'unchanged'
    },
    toneCurve: 'SurfacePixels luminance roll-off after lighting; no additional ACES curve or post-lighting dithering',
    unitySurfacePixels: {
      _TexelsPerPixel: processed || !item.processing.enabled ? 1 : item.processing.texels,
      _Dither: 0,
      _ColorLevels: 256
    },
    note: processed
      ? 'The exported PNGs match the map previews, including diffuse color corrections, grid sampling, color levels and dithering.'
      : 'The exported PNGs retain source colors and resolution. Apply saved diffuse saturation, contrast and brightness before color levels and dithering.'
  }, null, 2));
  return files;
}

export async function createArchive(studio: Studio, processed: boolean, all = false) {
  studio.endStroke();
  if (!all || studio.objects.length <= 1) return zipSync(await objectFiles(studio, studio.current, processed), { level: 6 });
  const files: Record<string, Uint8Array> = {};
  for (const [index, item] of studio.objects.entries()) {
    // Number folders so duplicate, reserved and case-equivalent names remain distinct on Windows.
    const name = item.modelName.replace(/\.(obj|fbx)$/i, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 100).replace(/[. ]+$/, '');
    const folder = String(index + 1).padStart(2, '0') + '-' + (name || 'Object');
    for (const [path, bytes] of Object.entries(await objectFiles(studio, item, processed))) files[folder + '/' + path] = bytes;
  }
  return zipSync(files, { level: 6 });
}

export async function exportMaps(studio: Studio, processed: boolean, all = false) {
  const blob = new Blob([new Uint8Array(await createArchive(studio, processed, all))], {
      type: 'application/zip'
    }),
    url = URL.createObjectURL(blob),
    link = document.createElement('a');
  const name = all ? 'Scene' : studio.modelName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_');
  link.href = url;
  link.download = `${name || 'material'}_${processed ? 'pixel' : 'source'}.zip`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  // Texture export does not save the model, editor settings, camera or history.
}
