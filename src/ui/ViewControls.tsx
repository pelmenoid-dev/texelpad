import { useLayoutEffect, useReducer, useRef } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react';
import { Box, Maximize, Lightbulb } from 'lucide-react';
import { Vector3 } from 'three';
import type { Studio } from '../studio';
import type { Axis } from '../navigation';

const axes = [
  ['x', 'Right', 'Left', '3'],
  ['y', 'Top', 'Bottom', '7'],
  ['z', 'Front', 'Back', '1']
] as const;

export function ViewControls({ studio, renderOpen, onToggleRender }: {
  studio: Studio | null;
  renderOpen: boolean;
  onToggleRender: () => void;
}) {
  return <div className="view-controls" role="group" aria-label="View navigation">
    {studio && studio.objects.length > 0 && <CameraControls studio={studio} />}
    <button className="view-button" type="button" aria-label="Lighting" aria-controls="render-panel"
      aria-expanded={renderOpen} title={renderOpen ? 'Hide lighting settings' : 'Show lighting settings'}
      onClick={event => {
        // On phones the two panels share a scroll area beneath the viewport.
        if (window.matchMedia('(max-width: 760px)').matches) event.currentTarget.closest('.workspace')?.scrollTo(0, 0);
        onToggleRender();
      }}>
      <Lightbulb size={16} />
    </button>
  </div>;
}

function CameraControls({ studio }: { studio: Studio }) {
  const nav = studio.navigation;
  const [, refresh] = useReducer(n => n + 1, 0);
  useLayoutEffect(() => {
    studio.controls.addEventListener('change', refresh);
    return () => studio.controls.removeEventListener('change', refresh);
  }, [studio]);
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | undefined>(undefined);
  const start = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !event.isPrimary) return;
    const handle = (event.target as Element).closest('button') ?? event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
  };
  const move = (event: PointerEvent) => {
    const gesture = drag.current;
    if (!gesture || event.pointerId !== gesture.id || !event.buttons) return;
    const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
    if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
    gesture.moved = true;
    gesture.x = event.clientX;
    gesture.y = event.clientY;
    nav.orbit(dx, dy);
  };
  const arrows = (event: KeyboardEvent) => {
    const dx = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    const dy = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (!dx && !dy) return;
    event.preventDefault();
    nav.orbit(dx * 16, dy * 16);
  };
  const inverse = studio.camera.quaternion.clone().invert();
  const project = (axis: Axis) => {
    const p = new Vector3();
    p[axis] = 1;
    return p.applyQuaternion(inverse);
  };
  const points = axes.map(([axis, plus, minus, key]) => ({ axis, plus, minus, key, p: project(axis) }));
  const ends = points.flatMap(({ axis, plus, minus, key, p }) => [1, -1].map(sign => ({
    axis, key, sign, name: (sign === 1 ? plus : minus) + ' view', point: p.clone().multiplyScalar(sign)
  })));
  return <>
    <div className="view-axes" onPointerDown={start} onKeyDown={arrows} title="Drag to orbit"
      onPointerMove={move}
      onPointerCancel={() => { drag.current = undefined; }}
      onClickCapture={e => {
        if (e.detail && drag.current?.moved) e.stopPropagation();
        drag.current = undefined;
      }}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        {points.map(({ axis, p }) => <line key={axis} className={'view-' + axis}
          x1={50 - p.x * 35} y1={50 + p.y * 35} x2={50 + p.x * 35} y2={50 - p.y * 35} />)}
      </svg>
      {ends.map(({ axis, key, sign, name, point }) => {
        return <button key={axis + sign} type="button" className={'view-axis view-' + axis}
          style={{ left: (50 + point.x * 35) + '%', top: (50 - point.y * 35) + '%', '--axis-depth': Math.round(100 + 100 * point.z) } as CSSProperties}
          aria-label={name} aria-pressed={nav.orthographic && point.z > .999999}
          data-far={point.z < -.001}
          title={name + ' · ' + (sign === 1 ? '' : 'Ctrl+') + 'Numpad ' + key + ' · Shift-click for opposite view'}
          onClick={e => nav.snap(axis, e.shiftKey ? -sign : sign, !e.shiftKey)}>
          <span data-negative={sign < 0}>{sign > 0 ? axis.toUpperCase() : '−' + axis.toUpperCase()}</span>
        </button>;
      })}
    </div>
    <button className="view-button view-projection" type="button" aria-label="Orthographic view" aria-pressed={nav.orthographic}
      title={(nav.orthographic ? 'Perspective' : 'Orthographic') + ' view · Numpad 5'}
      onClick={() => nav.toggleProjection()}>
      <Box size={17} />
    </button>
    <button className="view-button" type="button" title="Frame scene · F" aria-label="Frame scene" aria-keyshortcuts="F"
      onClick={() => { studio.frameModel(); studio.dirty = true; }}>
      <Maximize size={16} />
    </button>
  </>;
}
