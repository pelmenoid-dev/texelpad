import { useId } from 'react';
import type { Studio } from '../studio';
import { Slider } from './controls';
export function RenderPanel({
  studio: s,
  busy,
  open
}: {
  studio: Studio | null;
  busy: boolean;
  open: boolean;
}) {
  const id = useId(),
    lighting = s?.renderMode !== 'unlit';
  return <aside id="render-panel" className="material-panel editor-panel render-panel" aria-label="Lighting" hidden={!open}>
    <div className="editor-panel-body">
      <section className="lighting-settings" aria-label="Lighting settings">
        <div className="setting-heading">
          <h2 id={`${id}-lighting`}>Lighting</h2>
          <button
            className="setting-switch"
            type="button"
            role="switch"
            aria-labelledby={`${id}-lighting`}
            aria-checked={lighting}
            disabled={!s || busy}
            onClick={() => s?.setRenderMode(lighting ? 'unlit' : 'lit')}
          >
            <span className={`switch ${lighting ? 'on' : ''}`} aria-hidden="true"><span /></span>
          </button>
        </div>
        <div className="setting-parameters lighting-parameters" aria-disabled={!lighting}>
          <Slider
            label="Light rotation"
            disabled={!s || !lighting}
            value={s?.lightAngle ?? 35}
            min={0}
            max={360}
            step={1}
            suffix="°"
            onChange={v => {
              if (s) {
                s.lightAngle = v;
                s.updateMaterial();
                s.dirty = true;
                s.changed();
              }
            }}
          />
          {s?.materialMode === 'material' && <>
            <Slider
              label="Specular"
              disabled={!s || !lighting}
              value={s?.specStrength ?? .7}
              min={0}
              max={2}
              step={.05}
              onChange={v => {
                if (s) {
                  s.specStrength = v;
                  s.updateMaterial();
                  s.dirty = true;
                  s.changed();
                }
              }}
            />
            <Slider
              label="Glow"
              disabled={!s || !lighting}
              value={s?.glowStrength ?? 1.5}
              min={0}
              max={8}
              step={.1}
              onChange={v => {
                if (s) {
                  s.glowStrength = v;
                  s.updateMaterial();
                  s.dirty = true;
                  s.changed();
                }
              }}
            />
          </>}
        </div>
      </section>
    </div>
  </aside>;
}
