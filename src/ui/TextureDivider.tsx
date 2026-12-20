import { useLayoutEffect, useRef } from 'react';

export function TextureDivider() {
  const divider = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = divider.current!;
    const workspace = bar.parentElement!;
    const texture = workspace.querySelector<HTMLElement>('.texture-editor')!;
    const viewport = workspace.querySelector<HTMLElement>('.viewport')!;
    let drag: { id: number; origin: number; size: number; vertical: boolean } | undefined;

    const measure = () => {
      const vertical = bar.clientHeight > bar.clientWidth;
      const axis = vertical ? 'width' : 'height';
      const size = texture.getBoundingClientRect()[axis];
      const total = size + viewport.getBoundingClientRect()[axis];
      const style = getComputedStyle(bar);
      const min = parseFloat(style.getPropertyValue('--texture-min'));
      const max = total - parseFloat(style.getPropertyValue('--studio-min'));
      return { vertical, size, total, min, max };
    };
    const describe = () => {
      const { vertical, size, total, min, max } = measure();
      if (!total) return;
      const percent = (n: number) => String(Math.round(n / total * 100));
      bar.ariaOrientation = vertical ? 'vertical' : 'horizontal';
      bar.ariaValueMin = percent(min);
      bar.ariaValueMax = percent(max);
      bar.ariaValueNow = percent(size);
      bar.ariaValueText = `${percent(size)}% texture`;
    };
    const resize = (pixels: number) => {
      const { total, min, max } = measure();
      if (total <= 0) return;
      const share = Math.min(max, Math.max(min, pixels)) / total;
      // Grid tracks use the space left after the sidebars. Phones stack the
      // two views in a scrolling column with a shared height budget.
      workspace.style.setProperty('--texture-track', `${share * 100}fr`);
      workspace.style.setProperty('--studio-track', `${(1 - share) * 100}fr`);
      workspace.style.setProperty('--texture-share', String(share));
    };
    const reset = () => resize(measure().total / 2);
    const start = (event: PointerEvent) => {
      if (event.button !== 0 || !event.isPrimary || drag) return;
      event.preventDefault();
      bar.focus({ preventScroll: true });
      bar.setPointerCapture(event.pointerId);
      const { vertical, size } = measure();
      drag = { id: event.pointerId, vertical, size, origin: vertical ? event.clientX : event.clientY };
      bar.dataset.dragging = 'true';
    };
    const move = (event: PointerEvent) => {
      if (event.pointerId !== drag?.id) return;
      const delta = drag.vertical ? event.clientX - drag.origin : drag.origin - event.clientY;
      resize(drag.size + delta);
    };
    const stop = () => {
      if (drag && bar.hasPointerCapture(drag.id)) bar.releasePointerCapture(drag.id);
      drag = undefined;
      delete bar.dataset.dragging;
    };
    const key = (event: KeyboardEvent) => {
      const { vertical, size, min, max } = measure();
      const step = event.shiftKey ? 40 : 10;
      if (event.key === (vertical ? 'ArrowRight' : 'ArrowUp')) resize(size + step);
      else if (event.key === (vertical ? 'ArrowLeft' : 'ArrowDown')) resize(size - step);
      else if (event.key === 'Home') resize(min);
      else if (event.key === 'End') resize(max);
      else if (event.key === 'Enter') reset();
      else return;
      event.preventDefault();
    };
    const observer = new ResizeObserver(describe);
    observer.observe(texture);
    observer.observe(viewport);
    describe();
    const events = new AbortController();
    const options = { signal: events.signal };
    bar.addEventListener('pointerdown', start, options);
    bar.addEventListener('pointermove', move, options);
    bar.addEventListener('lostpointercapture', stop, options);
    bar.addEventListener('dblclick', reset, options);
    bar.addEventListener('keydown', key, options);
    window.addEventListener('blur', stop, options);
    return () => {
      stop();
      events.abort();
      observer.disconnect();
      for (const name of ['--texture-track', '--studio-track', '--texture-share']) workspace.style.removeProperty(name);
    };
  }, []);
  return <div ref={divider} className="texture-divider" role="separator" tabIndex={0}
    aria-label="Texture size" aria-controls="texture-editor" title="Drag to resize · Double-click for equal views" />;
}
