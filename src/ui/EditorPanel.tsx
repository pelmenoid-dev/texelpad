import { useId, useLayoutEffect, useRef, useState } from 'react';
import { bindTextureView } from '../texture-navigation';
import type { TextureRect } from '../texture-stroke';
import { Brush, Eraser, FolderInput, Grid3x3, SlidersHorizontal, SquarePen } from 'lucide-react';
import { MAPS } from '../maps';
import type { MapKind } from '../maps';
import type { Studio } from '../studio';
import { Slider, Tool } from './controls';
import { PixelisationSettings } from './PixelisationSettings';
import { ColorSettings } from './ColorSettings';
import { ProjectPalette } from './ProjectPalette';
import { TextureCanvas } from './TextureCanvas';
const names = {
  diffuse: 'Diffuse',
  spec: 'Specular',
  glow: 'Glow'
};
type Props = {
  children: React.ReactNode;
  editTrigger: React.Ref<HTMLButtonElement>;
  studio: Studio | null;
  busy: boolean;
  onMapUpload: (kind: MapKind) => void;
  onBrushChange: (key: 'size' | 'opacity' | 'hardness', value: number) => void;
};
export function EditorPanel({
  children,
  editTrigger,
  studio: s,
  busy,
  onMapUpload,
  onBrushChange
}: Props) {
  const id = useId();
  const material = s?.materialMode === 'material';
  const painting = s?.mode === 'paint' && !s.adjustmentTool;
  const active = s?.active ?? 'diffuse',
    pixels = s?.processed[active];
  const selectMap = (kind: MapKind) => s?.selectMap(kind);
  return <aside className="material-panel editor-panel paint-panel" aria-label="Painting">
    <div className="editor-panel-header">
      {children}
      {material && <div className="editor-tabs" role="tablist" aria-label="Texture maps">
        {MAPS.map(kind => <button
          type="button"
          key={kind}
          id={`${id}-${kind}-tab`}
          role="tab"
          aria-selected={active === kind}
          aria-controls={`${id}-map-panel`}
          tabIndex={active === kind ? 0 : -1}
          disabled={!s || busy}
          onClick={() => selectMap(kind)}
          onKeyDown={e => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
            e.preventDefault();
            const index = MAPS.indexOf(kind),
              next = MAPS[e.key === 'Home' ? 0 : e.key === 'End' ? MAPS.length - 1 : (index + (e.key === 'ArrowRight' ? 1 : -1) + MAPS.length) % MAPS.length];
            selectMap(next);
            document.getElementById(`${id}-${next}-tab`)?.focus();
          }}
        >
          {names[kind]}
        </button>)}
      </div>}
    </div>
    <div
      className="editor-panel-body"
      id={`${id}-map-panel`}
      role={material ? 'tabpanel' : 'group'}
      aria-label={material ? undefined : 'Diffuse'}
      aria-labelledby={material ? `${id}-${active}-tab` : undefined}
    >
      <div className="texture-controls">
        <div className="texture-preview">
          {!s?.textureEditing && <TextureCanvas studio={s} kind={active} name={names[active]} />}
          <div className="texture-source-meta">
            <div className="texture-actions" role="group" aria-label="Texture controls">
              <button
                type="button"
                className="button texture-load-button"
                aria-label="Load texture"
                title="Load texture"
                disabled={!s || busy}
                onClick={() => onMapUpload(active)}
              >
                <FolderInput size={17} />
              </button>
              <button
                type="button"
                className="button texture-uv-button"
                aria-label="Show UV layout"
                aria-pressed={s?.uvVisible ?? false}
                title={s?.uvVisible ? 'Hide UV layout' : 'Show UV layout'}
                disabled={!s?.meshes.length || busy}
                onClick={() => s?.setUvVisible(!s.uvVisible)}
              >UV</button>
              <button
                ref={editTrigger}
                type="button"
                className="button texture-edit-button"
                aria-label="Edit texture"
                aria-pressed={s?.textureEditing ?? false}
                aria-controls={s?.textureEditing ? 'texture-editor' : undefined}
                title={s?.textureEditing ? 'Close texture editor · Esc' : 'Edit texture'}
                disabled={!s?.hasTexture || busy}
                onClick={event => {
                  if (!s?.textureEditing) {
                    const workspace = event.currentTarget.closest('.workspace');
                    const lighting = workspace?.querySelector<HTMLElement>('.render-panel');
                    workspace?.scrollTo(0, window.matchMedia('(max-width: 760px)').matches ? lighting?.offsetHeight ?? 0 : 0);
                  }
                  s?.setTextureEditing(!s.textureEditing);
                }}
              >
                <SquarePen size={16} />
              </button>
            </div>
            {pixels && <span className="texture-source-size">{pixels.width} × {pixels.height}</span>}
          </div>
        </div>
      </div>
      <section className="paint-settings" aria-label="Tool settings">
        <div className="tools-grid" role="group" aria-label="Select tool">
          <Tool label="Brush · B" pressed={painting && s.brush.tool === 'brush'} onClick={() => s?.setTool('brush')}>
            <Brush size={19} />
          </Tool>
          <Tool label="Eraser · E" pressed={painting && s.brush.tool === 'eraser'} onClick={() => s?.setTool('eraser')}>
            <Eraser size={19} />
          </Tool>
          <Tool label="Pixelisation" pressed={s?.adjustmentTool === 'pixelisation'} onClick={() => s?.toggleAdjustmentTool('pixelisation')}>
            <Grid3x3 size={19} />
          </Tool>
          <Tool label="Colors" pressed={s?.adjustmentTool === 'colors'} disabled={active !== 'diffuse'}
            onClick={() => s?.toggleAdjustmentTool('colors')}>
            <SlidersHorizontal size={19} />
          </Tool>
        </div>
        {s?.adjustmentTool === 'colors' && <ColorSettings key={s.model.id} studio={s} />}
        {s?.adjustmentTool === 'pixelisation' && <PixelisationSettings key={s.model.id} studio={s} />}
        {!s?.adjustmentTool && <>
              <Slider
                label="Size"
                value={s?.brush.size ?? 24}
                min={1}
                max={128}
                step={1}
                suffix="px"
                onChange={v => onBrushChange('size', v)}
              />
              <Slider
                label="Opacity"
                value={(s?.brush.opacity ?? 1) * 100}
                min={1}
                max={100}
                step={1}
                suffix="%"
                onChange={v => onBrushChange('opacity', v / 100)}
              />
              {s?.brush.tool === 'brush' && <Slider
                label="Hardness"
                value={s.brush.hardness * 100}
                min={0}
                max={100}
                step={1}
                suffix="%"
                onChange={v => onBrushChange('hardness', v / 100)}
              />}
              {s?.brush.tool !== 'eraser' && <div className="palette-settings" role="group" aria-labelledby={`${id}-palette`}>
                <div className="field-heading" id={`${id}-palette`}>Color</div>
                {s && <ProjectPalette key={active} studio={s} />}
              </div>}
            </>}
      </section>
    </div>
  </aside>;
}

export function TextureEditor({ studio }: { studio: Studio }) {
  const stage = useRef<HTMLElement>(null);
  const [rect, setRect] = useState<TextureRect>();
  const kind = studio.active;
  const pixels = studio.processed[kind];
  const aspect = pixels.width / pixels.height;
  useLayoutEffect(() => stage.current?.focus({ preventScroll: true }), []);
  useLayoutEffect(() => bindTextureView(stage.current!, aspect, setRect), [aspect, studio.model, kind]);
  return <section ref={stage} id="texture-editor" className="texture-editor" aria-label="Texture editor"
    tabIndex={0} data-hand={studio.brush.tool === 'hand'}>
    {rect && <TextureCanvas studio={studio} kind={kind} name={names[kind]} view={rect} />}
  </section>;
}
