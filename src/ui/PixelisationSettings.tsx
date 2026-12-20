import type { Processing } from '../maps';
import type { Studio } from '../studio';
import { Slider } from './controls';

export function PixelisationSettings({ studio: s }: { studio: Studio }) {
  // Older projects can retain a disabled grid. Leave those settings intact
  // until the first edit, and start from the displayed native resolution.
  const { enabled, texels, dither, levels } = s.processing;
  const grid = enabled ? texels : 1;
  const update = (change: Partial<Omit<Processing, 'enabled'>>) =>
    s.setProcessing({ enabled: true, texels: grid, ...change });
  return <section className="pixelisation-settings" aria-label={s.objects.length > 1 ? `Pixelisation settings for ${s.modelName}` : 'Pixelisation settings'}>
    <Slider
      label="Texels per pixel"
      value={grid}
      min={1}
      max={64}
      step={.1}
      onChange={texels => update({ texels })}
    />
    <Slider
      label="Dithering"
      value={dither * 100}
      min={0}
      max={100}
      step={1}
      suffix="%"
      onChange={v => update({ dither: v / 100 })}
    />
    <Slider
      label="Color levels"
      value={levels}
      min={2}
      max={256}
      step={1}
      onChange={levels => update({ levels })}
    />
  </section>;
}
