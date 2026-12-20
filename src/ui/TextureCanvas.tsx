import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { canvasOf } from '../maps';
import type { MapKind, Pixels } from '../maps';
import type { Studio } from '../studio';
import { textureRect } from '../texture-stroke';
import type { TextureRect } from '../texture-stroke';

type Props = {
  studio: Studio | null;
  kind: MapKind;
  name: string;
  view?: TextureRect;
};

export function TextureCanvas({ studio, kind, name, view }: Props) {
  const editable = !!view;
  const ref = useRef<HTMLCanvasElement>(null), overlay = useRef<HTMLCanvasElement>(null), cursor = useRef<HTMLDivElement>(null);
  const pixels = studio?.processed[kind];
  useEffect(() => {
    if (!studio || !ref.current) return;
    const canvas = ref.current;
    const draw = (pixels: Pixels) => canvasOf(pixels, canvas);
    draw(studio.processed[kind]);
    // Paint frames update the canvas without rerendering the editor controls.
    const unsubscribe = studio.subscribeTexture(kind, draw);
    const unbind = editable ? studio.bindTextureCanvas(canvas) : undefined;
    return () => { unsubscribe(); unbind?.(); };
  }, [studio, kind, editable]);
  const path = useMemo(() => {
    if (!studio?.uvVisible) return;
    const path = new Path2D();
    for (const mesh of studio.meshes) {
      const { geometry } = mesh, uv = geometry.getAttribute('uv'), index = geometry.index;
      if (!uv) continue;
      const edges = new Set<string>();
      for (let i = 0; i < (index?.count ?? uv.count); i += 3) {
        const ids = [0, 1, 2].map(k => index ? index.getX(i + k) : i + k);
        for (let k = 0; k < 3; k++) {
          const a = ids[k], b = ids[(k + 1) % 3], key = a < b ? `${a}:${b}` : `${b}:${a}`;
          if (edges.has(key)) continue;
          edges.add(key);
          path.moveTo(uv.getX(a), 1 - uv.getY(a));
          path.lineTo(uv.getX(b), 1 - uv.getY(b));
        }
      }
    }
    return path;
  }, [studio, studio?.model, studio?.uvVisible]);
  // Only rasterize the visible area, even at high zoom. Keep UV strokes
  // one screen pixel wide while moving the texture underneath.
  useLayoutEffect(() => {
    const canvas = overlay.current;
    if (!canvas || !path || !pixels) return;
    const draw = () => {
      const box = canvas.getBoundingClientRect(), ratio = Math.min(devicePixelRatio, 2);
      const width = Math.max(1, Math.round(box.width * ratio)), height = Math.max(1, Math.round(box.height * ratio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const rect = view ?? textureRect(box.width, box.height, pixels.width, pixels.height);
      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, box.width, box.height);
      const fitted = new Path2D();
      fitted.addPath(path, new DOMMatrix([rect.width, 0, 0, rect.height, rect.left, rect.top]));
      ctx.strokeStyle = 'rgb(255 255 255 / 70%)';
      ctx.lineWidth = 2.5;
      ctx.stroke(fitted);
      ctx.strokeStyle = 'rgb(25 22 33 / 85%)';
      ctx.lineWidth = 1;
      ctx.stroke(fitted);
    };
    draw();
    if (view) return;
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [path, view, pixels?.width, pixels?.height]);
  const tool = studio?.brush.tool;
  const image = (
    <canvas ref={ref} className={editable ? 'texture-paint-canvas' : 'texture-preview-canvas'}
      role="img" aria-label={`${name} texture ${editable ? 'editor' : 'preview'}`}
      onPointerMove={e => {
        if (!cursor.current || !studio || !pixels) return;
        const box = e.currentTarget.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top;
        const rect = textureRect(box.width, box.height, pixels.width, pixels.height);
        const visible = e.pointerType !== 'touch' && tool !== 'hand' && x >= rect.left && y >= rect.top && x < rect.left + rect.width && y < rect.top + rect.height;
        cursor.current.style.display = visible ? 'block' : 'none';
        cursor.current.style.left = `${x + (view?.left ?? 0)}px`;
        cursor.current.style.top = `${y + (view?.top ?? 0)}px`;
      }}
      onPointerLeave={() => { if (cursor.current) cursor.current.style.display = 'none'; }}
    />
  );
  return <>
    {view ? <div className="texture-sheet" style={view}>{image}</div> : image}
    {editable && <div ref={cursor} className="brush-cursor" aria-hidden="true"
      style={{ width: tool === 'pick' ? 1 : studio?.brush.size, height: tool === 'pick' ? 1 : studio?.brush.size }} />}
    {path && <canvas ref={overlay} className="texture-uv-overlay" aria-hidden="true" />}
  </>;
}
