import { useState } from 'react';
import { Brush, Check, Lock, LockOpen, Move, Rotate3D, Scaling, X } from 'lucide-react';
import { MathUtils } from 'three';
import type { Studio, ViewportMode } from '../studio';

const tools = [
  ['paint', 'Paint', 'Q', Brush, 'Paint · Q'],
  ['translate', 'Move', 'G W', Move, 'Move · G, axis, distance, Enter'],
  ['rotate', 'Rotate', 'R', Rotate3D, 'Rotate · R, angle, Enter'],
  ['scale', 'Scale', 'S', Scaling, 'Scale · S, factor, Enter']
] as const;

export function SceneTools({ studio }: { studio: Studio }) {
  if (!studio.model.visible) return null;
  const entry = studio.transformEntry;
  return <div role="group" className="scene-tools" aria-label="Viewport tools">
    <div className="scene-actions">
      {tools.map(([mode, label, key, Icon, title]) => <button
        key={mode}
        type="button"
        title={title}
        aria-label={label}
        aria-keyshortcuts={key}
        aria-pressed={studio.mode === mode}
        onClick={() => studio.setMode(mode)}
      >
        <Icon size={17} />
        <span>{label}</span>
      </button>)}
    </div>
    {entry ? <div className="transform-entry">
      <output aria-live="polite" aria-label={entry.name} aria-invalid={!entry.valid}>{entry.label}</output>
      <button type="button" aria-label={'Apply ' + entry.name.toLowerCase()} title="Apply · Enter" disabled={!entry.valid}
        onClick={() => studio.finishEntry()}><Check size={16} /></button>
      <button type="button" aria-label={'Cancel ' + entry.name.toLowerCase()} title="Cancel · Esc"
        onClick={() => studio.finishEntry(false)}><X size={16} /></button>
    </div> : studio.mode !== 'paint' && <TransformFields key={studio.model.uuid + studio.mode} studio={studio} mode={studio.mode} />}
  </div>;
}

const transformLabels = { translate: 'Position', rotate: 'Rotation', scale: 'Scale' };
function TransformFields({ studio, mode }: { studio: Studio; mode: Exclude<ViewportMode, 'paint'> }) {
  const [draft, setDraft] = useState<{ axis: string; text: string }>();
  const model = studio.model;
  const label = transformLabels[mode];
  return <fieldset className="object-transform" aria-label={mode === 'rotate' ? 'Rotation in degrees' : label}>
    {(['x', 'y', 'z'] as const).map(axis => {
      const value = mode === 'rotate' ? MathUtils.radToDeg(model.rotation[axis])
        : mode === 'translate' ? model.position[axis] : model.scale[axis];
      const title = axis.toUpperCase();
      return <label key={axis} className="number-field">{title}
        <input type="number" aria-label={`${label} ${title}`} step={mode === 'rotate' ? 1 : .01}
          min={mode === 'scale' ? .001 : -1000} max={1000}
          value={draft?.axis === axis ? draft.text : Number(value.toFixed(3))}
          onChange={e => {
            const n = e.target.valueAsNumber;
            setDraft({ axis, text: e.target.value });
            if (!Number.isFinite(n) || Math.abs(n) > 1000 || (mode === 'scale' && n < .001)) return;
            if (mode === 'rotate') model.rotation[axis] = MathUtils.degToRad(n);
            else if (mode === 'translate') model.position[axis] = n;
            else return studio.setScale(axis, n);
            studio.transformChanged();
          }}
          onFocus={() => studio.beginTransform()}
          onBlur={() => { studio.endTransform(); setDraft(undefined); }}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }}
        />
        {mode === 'rotate' && <span aria-hidden="true">°</span>}
      </label>;
    })}
    {mode === 'scale' && <button className="scale-lock" type="button" aria-label="Lock proportions"
      aria-pressed={studio.scaleLocked} title={studio.scaleLocked ? 'Unlock proportions' : 'Lock proportions'}
      onClick={() => { studio.scaleLocked = !studio.scaleLocked; studio.changed(); }}>
      {studio.scaleLocked ? <Lock size={15} /> : <LockOpen size={15} />}
    </button>}
  </fieldset>;
}
