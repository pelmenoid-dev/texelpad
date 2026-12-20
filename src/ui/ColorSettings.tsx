import { RotateCcw } from 'lucide-react';
import { neutralColors } from '../maps';
import type { Studio } from '../studio';
import { Slider } from './controls';

const fields = [
  ['brightness', 'Brightness'],
  ['contrast', 'Contrast'],
  ['saturation', 'Saturation']
] as const;

export function ColorSettings({ studio }: { studio: Studio }) {
  const colors = studio.processing.colors ?? neutralColors;
  return <section className="color-settings" aria-label={`Color settings for ${studio.modelName}`}>
    {fields.map(([key, label]) => <Slider key={key} label={label}
      value={colors[key]} min={-100} max={100} step={1} suffix="%"
      onChange={value => studio.setColors({ ...colors, [key]: value })} />)}
    <button type="button" className="button reset-colors" aria-label="Reset colors"
      disabled={!studio.processing.colors} onClick={() => studio.setColors(neutralColors)}>
      <RotateCcw size={14} />Reset
    </button>
  </section>;
}
