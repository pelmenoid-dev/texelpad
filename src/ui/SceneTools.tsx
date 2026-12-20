import { useLayoutEffect, useRef, useState } from 'react';
import { Brush, Check, Eye, EyeOff, Lock, LockOpen, Move, Plus, Rotate3D, Scaling, Trash2, X } from 'lucide-react';
import { MathUtils } from 'three';
import type { PaintObject } from '../paint-object';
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

type ObjectListProps = {
  studio: Studio;
  busy: boolean;
  onAdd: () => void;
  onOpenDialog: () => void;
};

export function ObjectList({ studio, busy, onAdd, onOpenDialog }: ObjectListProps) {
  const section = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [pendingRemoval, setPendingRemoval] = useState<PaintObject | null>(null);
  useLayoutEffect(() => {
    if (pendingRemoval) dialog.current?.showModal();
  }, [pendingRemoval]);
  const remove = () => {
    if (!pendingRemoval) return;
    dialog.current?.close();
    setPendingRemoval(null);
    studio.removeObject(pendingRemoval);
    requestAnimationFrame(() => {
      const selected = list.current?.querySelector<HTMLButtonElement>('.selected .object-select');
      (selected ?? section.current?.querySelector<HTMLButtonElement>('.add-object'))?.focus({ preventScroll: true });
    });
  };
  useLayoutEffect(() => {
    const container = list.current;
    const row = container?.querySelector<HTMLElement>('.selected');
    if (!container || !row) return;
    const top = row.offsetTop, bottom = top + row.offsetHeight;
    if (top < container.scrollTop) container.scrollTop = top;
    if (bottom > container.scrollTop + container.clientHeight) container.scrollTop = bottom - container.clientHeight;
  }, [studio.current]);
  return <section ref={section} className="scene-objects" aria-label="Objects">
    <div className="setting-heading">
      <h2>Objects</h2>
      <button type="button" className="button add-object" aria-label="Add model" disabled={busy}
        title="Add OBJ, FBX or .pxwork files" onClick={onAdd}>
        <Plus size={15} />Add
      </button>
    </div>
    {studio.objects.length > 0 && <div ref={list} className="object-list">
      {studio.objects.map(item => {
        const selected = studio.current === item, visible = item.model.visible;
        const action = `${visible ? 'Hide' : 'Show'} ${item.modelName}`;
        const removeLabel = `Remove ${item.modelName}`;
        const triangles = Math.round(item.triangles);
        return <div className={`object-row${selected ? ' selected' : ''}`} key={item.model.uuid} data-visible={visible}>
          <button className="object-select" type="button" aria-pressed={selected}
            title={`${item.modelName} · ${triangles.toLocaleString('en-US')} ${triangles === 1 ? 'triangle' : 'triangles'}`}
            onClick={() => studio.selectObject(item)}>
            <span>{item.modelName}</span>
          </button>
          <button className="object-visibility" type="button" aria-label={action} title={action}
            onClick={() => studio.setVisible(item, !visible)}>
            {visible ? <Eye size={14} /> : <EyeOff size={14} />}
          </button>
          <button className="object-remove" type="button" aria-label={removeLabel} title={removeLabel} disabled={busy}
            onClick={() => { onOpenDialog(); setPendingRemoval(item); }}>
            <Trash2 size={14} />
          </button>
        </div>;
      })}
    </div>}
    {pendingRemoval && <dialog ref={dialog} className="remove-dialog" aria-labelledby="remove-title"
      aria-describedby="remove-description" onClose={() => setPendingRemoval(null)}>
      <h2 id="remove-title">Remove object?</h2>
      <p id="remove-description">This will remove <strong>{pendingRemoval.modelName}</strong> and its maps from the scene. Press Ctrl+Z to undo.</p>
      <div className="remove-actions">
        <button className="button" type="button" onClick={() => dialog.current?.close()}>Cancel</button>
        <button className="button remove-confirm" type="button" onClick={remove}>Remove</button>
      </div>
    </dialog>}
  </section>;
}
