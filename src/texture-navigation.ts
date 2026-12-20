import { textureRect } from './texture-stroke';
import type { TextureRect } from './texture-stroke';

type Point = { x: number; y: number };
const gap = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const center = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

// Zoom in CSS pixels. Paint hit testing reads the resulting sheet bounds,
// while the source canvas and all saved project settings keep their own sizes.
export function bindTextureView(stage: HTMLElement, aspect: number, show: (rect: TextureRect) => void) {
  let zoom = 1;
  let rect: TextureRect;
  let pan: (Point & { id: number }) | undefined;
  const touches = new Map<number, Point>();
  let pinching = false;
  const local = (e: MouseEvent) => {
    const box = stage.getBoundingClientRect();
    return { x: e.clientX - box.left - stage.clientLeft, y: e.clientY - box.top - stage.clientTop };
  };
  let fittedWidth = 0, fittedHeight = 0;
  const fit = () => {
    zoom = 1;
    fittedWidth = stage.clientWidth;
    fittedHeight = stage.clientHeight;
    rect = textureRect(fittedWidth, fittedHeight, aspect, 1);
    show(rect);
  };
  const place = (start: Point, end: Point, factor: number) => {
    const next = clamp(zoom * factor, 1, 64);
    fittedWidth = stage.clientWidth;
    fittedHeight = stage.clientHeight;
    const base = textureRect(fittedWidth, fittedHeight, aspect, 1);
    const width = base.width * next, height = base.height * next;
    const scale = width / rect.width;
    const spareX = fittedWidth - width, spareY = fittedHeight - height;
    rect = {
      width, height,
      left: spareX >= 0 ? spareX / 2 : clamp(end.x - (start.x - rect.left) * scale, spareX, 0),
      top: spareY >= 0 ? spareY / 2 : clamp(end.y - (start.y - rect.top) * scale, spareY, 0)
    };
    zoom = next;
    show(rect);
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    if (e.buttons || !e.deltaY) return;
    stage.focus({ preventScroll: true });
    const point = local(e);
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stage.clientHeight : 1);
    place(point, point, Math.exp(-clamp(delta, -500, 500) * (e.ctrlKey ? .01 : .002)));
  };
  const key = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const point = { x: stage.clientWidth / 2, y: stage.clientHeight / 2 };
    if (e.key === 'Home') fit();
    else if (e.key === '+' || e.key === '=') place(point, point, 1.25);
    else if (e.key === '-') place(point, point, .8);
    else return;
    e.preventDefault();
  };
  const down = (e: PointerEvent) => {
    const point = local(e);
    if (e.pointerType === 'touch') {
      touches.set(e.pointerId, point);
      if (touches.size >= 2 || pinching) {
        pinching = true;
        pan = undefined;
        // Transfer the first finger from the paint canvas to the gesture.
        for (const id of touches.keys()) stage.setPointerCapture(id);
        e.stopPropagation();
        return;
      }
    }
    if (e.button !== 1 && !(e.button === 0 && stage.dataset.hand === 'true')) return;
    e.preventDefault();
    e.stopPropagation();
    stage.focus({ preventScroll: true });
    stage.setPointerCapture(e.pointerId);
    pan = { id: e.pointerId, ...point };
    stage.dataset.panning = 'true';
  };
  const move = (e: PointerEvent) => {
    if (touches.has(e.pointerId)) {
      const [a, b] = touches.values();
      touches.set(e.pointerId, local(e));
      if (pinching && touches.size === 2) {
        const [c, d] = touches.values();
        place(center(a, b), center(c, d), gap(c, d) / Math.max(1, gap(a, b)));
        return;
      }
    }
    if (pan?.id !== e.pointerId) return;
    const next = local(e);
    place(pan, next, 1);
    Object.assign(pan, next);
  };
  const finish = (e: PointerEvent) => {
    touches.delete(e.pointerId);
    if (!touches.size) pinching = false;
    if (e.pointerId === pan?.id || !pinching) {
      pan = undefined;
      delete stage.dataset.panning;
    }
  };
  // The first resize notification can arrive after the first zoom gesture.
  const observer = new ResizeObserver(() => {
    if (stage.clientWidth === fittedWidth && stage.clientHeight === fittedHeight) return;
    if (zoom === 1 || !rect.width) return fit();
    // Keep the same texel in the center as the divider moves.
    place({ x: fittedWidth / 2, y: fittedHeight / 2 }, { x: stage.clientWidth / 2, y: stage.clientHeight / 2 }, 1);
  });
  observer.observe(stage);
  fit();
  const events = new AbortController();
  const options = { capture: true, signal: events.signal };
  stage.addEventListener('wheel', wheel, { ...options, passive: false });
  stage.addEventListener('keydown', key, options);
  stage.addEventListener('pointerdown', down, options);
  stage.addEventListener('pointermove', move, options);
  stage.addEventListener('pointerup', finish, options);
  stage.addEventListener('pointercancel', finish, options);
  return () => {
    events.abort();
    observer.disconnect();
    delete stage.dataset.panning;
  };
}
