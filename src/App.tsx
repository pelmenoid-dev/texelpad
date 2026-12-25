import { useEffect, useReducer, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Download, X } from 'lucide-react';
import { Studio } from './studio';
import type { MapKind } from './maps';
import { exportMaps } from './export';
import { decodeProject, restoreProject, saveProject, defaultProjectUI, readSessionHandoff, finishSessionHandoff } from './project';
import type { ProjectUI } from './project';
import { EditorPanel, TextureEditor } from './ui/EditorPanel';
import { TextureDivider } from './ui/TextureDivider';
import { RenderPanel } from './ui/RenderPanel';
import { ProjectMenu } from './ui/ProjectMenu';
import { SettingsMenu } from './ui/SettingsMenu';
import { EditMenu } from './ui/EditMenu';
import { ViewControls } from './ui/ViewControls';
import { SceneTools } from './ui/SceneTools';
import { ObjectList } from './ui/ObjectList';
import { captureDevSession } from './devSession';
let devSession = import.meta.hot ? captureDevSession() : undefined;
export default function App() {
  const host = useRef<HTMLDivElement>(null),
    studio = useRef<Studio | null>(null),
    cursorRef = useRef<HTMLDivElement>(null);
  const modelInput = useRef<HTMLInputElement>(null),
    mapInput = useRef<HTMLInputElement>(null),
    uploadKind = useRef<MapKind>('diffuse');
  const [, redraw] = useReducer(n => n + 1, 0),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(() => Boolean(sessionStorage.getItem('pixel-workshop-handoff'))),
    [exportAll, setExportAll] = useState(false),
    [exportOpen, setExportOpen] = useState(false),
    [renderOpen, setRenderOpen] = useState(false),
    [exportProcessed, setExportProcessed] = useState(false);
  const exportTrigger = useRef<HTMLButtonElement>(null);
  const editTextureTrigger = useRef<HTMLButtonElement>(null);
  const closeTextureEditor = () => {
    studio.current?.setTextureEditing(false);
    editTextureTrigger.current?.focus({ preventScroll: true });
  };
  const projectInput = useRef<HTMLInputElement>(null),
    saveAction = useRef<() => void>(() => { }),
    busyRef = useRef(busy);
  const reduced = useReducedMotion();
  const s = studio.current;
  const applyUI = (ui: ProjectUI) => {
    setExportAll(false);
    setExportProcessed(ui.exportProcessed);
    setExportOpen(ui.exportOpen);
  };
  useEffect(() => {
    if (!host.current) return;
    let active = true;
    let instance: Studio | undefined;
    const cleanup = () => {
      active = false;
      instance?.dispose();
      if (import.meta.env.DEV && window.__workshop === instance) delete window.__workshop;
      studio.current = null;
    };
    try {
      const created = new Studio(host.current, redraw, setError, (x, y, visible) => {
        const c = cursorRef.current;
        if (c) {
          c.style.display = visible ? 'block' : 'none';
          c.style.left = `${x}px`;
          c.style.top = `${y}px`;
        }
      });
      instance = created;
      studio.current = created;
      if (import.meta.env.DEV) window.__workshop = created;
      const resumed = devSession;
      if (resumed) {
        applyUI(restoreProject(created, resumed));
        created.dirty = resumed.dirty;
        setTimeout(() => {
          if (devSession === resumed) devSession = undefined;
        }, 0);
      }
      redraw();
      void (resumed ? Promise.resolve(undefined) : readSessionHandoff()).then(data => {
        if (!active || !data) return;
        applyUI(restoreProject(created, data));
        created.dirty = data.dirty;
        finishSessionHandoff();
        redraw();
      }).catch(e => {
        if (active) setError(`Session recovery could not be opened: ${String(e)}. Your backup file is unchanged.`);
      }).finally(() => {
        if (active) {
          busyRef.current = false;
          setBusy(false);
        }
      });
    } catch (e) {
      cleanup();
      busyRef.current = false;
      setBusy(false);
      setError(`Could not open the 3D studio: ${String(e)}. Check that your browser supports WebGL2.`);
    }
    return cleanup;
  }, []);
  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      const s = studio.current;
      if (!s?.transformEntry || (event.target instanceof Element && event.target.closest('.transform-entry'))) return;
      if (event.target === s.renderer.domElement) {
        event.preventDefault();
        event.stopPropagation();
      }
      s.finishEntry(event.button !== 2);
    };
    const onKey = (e: KeyboardEvent) => {
      const s = studio.current;
      if (!s || document.querySelector('dialog[open]')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!busyRef.current) saveAction.current();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        if (!busyRef.current) projectInput.current?.click();
        return;
      }
      if (busyRef.current || e.defaultPrevented || e.isComposing || /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)) return;
      const key = e.key.toLowerCase();
      const command = e.ctrlKey || e.metaKey;
      if (e.key === 'Delete' && !s.transformEntry && !command && !e.altKey && !e.shiftKey) {
        if (!s.objects.length || s.transform.dragging || s.paintingStroke ||
          (e.target as HTMLElement).isContentEditable || document.querySelector('.export-panel, .color-popover, [role="menu"]')) return;
        e.preventDefault();
        if (!e.repeat) s.removeObject(s.current);
        return;
      }
      if (!e.altKey && s.objects.length && !s.transform.dragging) {
        if (s.transformEntry && !command && (key === 'enter' || key === 'escape')) {
          if (key === 'enter' && (e.target as Element).closest?.('.transform-entry button')) return;
          e.preventDefault();
          if (key === 'escape' || s.transformEntry.valid) s.finishEntry(key === 'enter');
          return;
        }
        const letter = /^Key[GRSXYZ]$/.test(e.code) ? e.code.slice(-1).toLowerCase() : key;
        const mode = letter === 'g' ? 'translate' : letter === 'r' ? 'rotate' : letter === 's' ? 'scale' : undefined;
        if (!command && mode && s.model.visible) {
          e.preventDefault();
          if (!e.repeat) s.startEntry(mode);
          return;
        }
        // During a command, physical numpad digits enter values even with Num Lock off.
        const typed = /^Numpad[0-9]$/.test(e.code) ? e.code.slice(-1)
          : e.code === 'NumpadDecimal' ? '.' : letter;
        if (!command && (s.transformEntry || !e.code.startsWith('Numpad')) && s.typeTransform(typed)) {
          e.preventDefault();
          return;
        }
        const axis = { Numpad1: 'z', Numpad3: 'x', Numpad7: 'y' }[e.code] as 'x' | 'y' | 'z' | undefined;
        if (axis || e.code === 'Numpad5') {
          e.preventDefault();
          if (axis) s.navigation.snap(axis, command ? -1 : 1);
          else s.navigation.toggleProjection();
          return;
        }
      }
      if (e.key === 'Escape') {
        setExportOpen(false);
        if (s.cancelColorPick() || exportTrigger.current?.getAttribute('aria-controls')) return;
        if (s.mode !== 'paint') {
          s.transform.reset();
          s.setMode('paint');
        } else if (s.textureEditing) closeTextureEditor();
      }
      if (command && (key === 'z' || e.code === 'KeyZ')) {
        e.preventDefault();
        e.shiftKey ? s.redo() : s.undo();
        return;
      }
      if (command && (key === 'y' || e.code === 'KeyY')) {
        e.preventDefault();
        s.redo();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tools = {
        b: 'brush',
        e: 'eraser',
        i: 'pick',
        h: 'hand'
      } as const;
      if (key in tools) s.setTool(tools[key as keyof typeof tools]);
      const modes = { q: 'paint', w: 'translate' } as const;
      if (key in modes && s.objects.length) s.setMode(modes[key as keyof typeof modes]);
      if (key === 'f') {
        s.frameModel();
        s.dirty = true;
      }
      if (e.key === '[' || e.key === ']') {
        s.endStroke();
        s.dirty = true;
        s.brush.size = Math.max(1, Math.min(128, s.brush.size + (e.key === ']' ? 2 : -2)));
        redraw();
      }
    };
    const unload = (e: BeforeUnloadEvent) => {
      if (studio.current?.dirty || studio.current?.transformEntry || studio.current?.hasPendingPaint) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('beforeunload', unload);
    const blur = () => studio.current?.endStroke();
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('beforeunload', unload);
      window.removeEventListener('blur', blur);
    };
  }, []);
  const run = async (fn: () => Promise<void>) => {
    if (busyRef.current) return;
    studio.current?.endStroke();
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
      redraw();
    }
  };
  const ui: ProjectUI = {
    processed: s?.processing.enabled ?? true,
    exportProcessed,
    mobilePanel: 'maps',
    exportOpen,
    helpOpen: false
  };
  if (import.meta.hot) window.__workshopUI = ui;
  saveAction.current = () => {
    void run(async () => {
      if (studio.current) await saveProject(studio.current, ui);
    });
  };
  const openProject = (file: File) => {
    studio.current?.finishEntry();
    studio.current?.endStroke();
    if (studio.current?.dirty && !window.confirm('Open this project and replace the current unsaved work? Save a project first to keep it.')) return;
    void run(async () => {
      const project = await decodeProject(file);
      if (studio.current) {
        applyUI(restoreProject(studio.current, project));
      }
    });
  };
  const newProject = () => {
    if (!s) return;
    s.finishEntry();
    s.endStroke();
    if (s.dirty && !window.confirm('Create a new project and discard unsaved changes? Save the current project first to keep it.')) return;
    s.newProject();
    applyUI(defaultProjectUI);
    setError('');
  };
  const brushChange = (key: 'size' | 'opacity' | 'hardness', value: number) => {
    if (!s || !Number.isFinite(value)) return;
    s.endStroke();
    s.brush[key] = value;
    s.dirty = true;
    redraw();
  };
  const requestMap = (kind: MapKind) => {
    uploadKind.current = kind;
    mapInput.current?.click();
  };
  const loadModels = (files: File[]) => {
    if (!files.length) return;
    s?.endStroke();
    if (s?.dirty && !s.objects.length && (s.history.past.length || s.history.future.length)
      && files.every(file => /\.pxwork$/i.test(file.name))
      && !window.confirm('Adding objects with their own maps will replace the unsaved textures in this empty scene. Continue?')) return;
    void run(async () => {
      await studio.current?.importModels(files);
    });
  };
  const all = exportAll && (s?.objects.length ?? 0) > 1;
  const grid = s?.processing.enabled && s.processing.texels > 1 ? s.processed.diffuse : undefined;
  return <div className="app-shell">
    <header className="topbar">
      <div className="brand"><h1>Texelpad</h1></div>
      <div className="document-menus" role="group" aria-label="Workspace commands">
        <ProjectMenu
          busy={busy}
          hasProject={!!s}
          onOpen={() => projectInput.current?.click()}
          onSave={() => saveAction.current()}
          onNew={newProject}
          onExpand={() => setExportOpen(false)}
        />
        <EditMenu studio={s} busy={busy} onExpand={() => setExportOpen(false)} />
        <SettingsMenu studio={s} busy={busy} onExpand={() => setExportOpen(false)} />
      </div>
      <div className="topbar-end">
        <button
          ref={exportTrigger}
          aria-label="Export"
          title="Export"
          className="button primary"
          disabled={!s || busy}
          onClick={() => setExportOpen(!exportOpen)}
          aria-expanded={exportOpen}
          aria-controls={exportOpen ? 'export-options' : undefined}
        >
          <Download size={16} />
          <span>Export</span>
        </button>
        <AnimatePresence>
          {exportOpen && <motion.div
            id="export-options"
            className="export-panel"
            onKeyDown={e => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setExportOpen(false);
                exportTrigger.current?.focus();
              }
            }}
            initial={{
              opacity: 0,
              y: reduced ? 0 : -6
            }}
            animate={{
              opacity: 1,
              y: 0
            }}
            exit={{
              opacity: 0
            }}
            transition={{
              duration: .16
            }}
          >
            <div className="panel-heading">
              <h2>Export textures</h2>
              <button
                className="icon-button"
                aria-label="Close export"
                onClick={() => {
                  setExportOpen(false);
                  exportTrigger.current?.focus();
                }}
              >
                <X size={16} />
              </button>
            </div>
            {s && s.objects.length > 1 && <select
              className="object-picker"
              aria-label="Objects to export"
              value={all ? 'all' : 'active'}
              onChange={e => setExportAll(e.target.value === 'all')}
            >
              <option value="active">{s.modelName}</option>
              <option value="all">All objects ({s.objects.length})</option>
            </select>}
            <fieldset aria-label="Maps to export">
              <label className={`export-choice ${!exportProcessed ? 'selected' : ''}`}>
                <input
                  type="radio"
                  name="export"
                  checked={!exportProcessed}
                  onChange={() => setExportProcessed(false)}
                />
                <span><strong>Original</strong><small>Brushwork before color and grid adjustments</small></span>
              </label>
              <label className={`export-choice ${exportProcessed ? 'selected' : ''}`}>
                <input
                  type="radio"
                  name="export"
                  checked={exportProcessed}
                  onChange={() => setExportProcessed(true)}
                />
                <span>
                  <strong>Pixel grid</strong>
                  <small>
                    {all ? 'Uses each object’s color and grid settings'
                      : grid ? `${grid.width}×${grid.height} · Preview colors` : 'Original map sizes · Preview colors'}
                  </small>
                </span>
              </label>
            </fieldset>
            <button
              className="button primary full"
              disabled={busy}
              onClick={() => run(async () => {
                if (s) {
                  await exportMaps(s, exportProcessed, all);
                  setExportOpen(false);
                }
              })}
            >
              <Download size={16} />Download ZIP</button>
          </motion.div>}
        </AnimatePresence>
      </div>
    </header>
    <input
      ref={projectInput}
      type="file"
      accept=".pxwork"
      className="file-input"
      aria-label="Project file"
      onChange={e => {
        const file = e.target.files?.[0];
        if (file) openProject(file);
        e.target.value = '';
      }}
    />
    <input
      ref={modelInput}
      type="file"
      multiple
      accept=".obj,.fbx,.pxwork"
      className="file-input"
      aria-label="Model file"
      onChange={e => {
        loadModels(Array.from(e.target.files ?? []));
        e.target.value = '';
      }}
    />
    <input
      ref={mapInput}
      type="file"
      accept=".png,.jpg,.jpeg,image/png,image/jpeg"
      className="file-input"
      aria-label="Texture file"
      onChange={e => {
        const f = e.target.files?.[0];
        if (f) run(async () => {
          await studio.current?.loadMap(f, uploadKind.current);
        });
        e.target.value = '';
      }}
    />
    <main className="workspace" inert={busy || undefined}>
      <EditorPanel
        editTrigger={editTextureTrigger}
        studio={s}
        busy={busy}
        onMapUpload={requestMap}
        onBrushChange={brushChange}
      >
        {s && <ObjectList studio={s} busy={busy} run={run} onAdd={() => modelInput.current?.click()} onExpand={() => setExportOpen(false)} />}
      </EditorPanel>
      {s?.textureEditing && <>
        <TextureDivider />
        <TextureEditor studio={s} />
      </>}
      <section className="studio-panel" aria-label="Studio">
        <div
          ref={host}
          className={`viewport tool-${s?.mode === 'paint' ? s.brush.tool : s?.mode}`}
          onDragOver={e => e.preventDefault()}
          onDrop={e => {
            e.preventDefault();
            const files = Array.from(e.dataTransfer.files);
            const f = files[0];
            if (!f) return;
            if (/\.pxwork$/i.test(f.name) && files.length === 1 && !s?.objects.length) {
              openProject(f);
            } else if (/\.(obj|fbx|pxwork)$/i.test(f.name)) {
              loadModels(files);
            } else run(async () => {
              await studio.current?.loadMap(f, studio.current.active);
            });
          }}
        >
          <div
            ref={cursorRef}
            className="brush-cursor"
            style={{
              width: s?.brush.size ?? 24,
              height: s?.brush.size ?? 24
            }}
          />
        </div>
        {s && s.objects.length > 0 && <SceneTools studio={s} />}
        <ViewControls studio={s} renderOpen={renderOpen} onToggleRender={() => setRenderOpen(open => !open)} />
        <div className="viewport-bottom">
          <label
            className="viewport-button wireframe-toggle"
            title={s?.wireframe?.visible ? 'Hide model wireframe' : 'Show model wireframe'}
          >
            <input
              type="checkbox"
              disabled={!s?.meshes.length}
              checked={s?.wireframe?.visible ?? false}
              onChange={e => s?.setWireframeVisible(e.target.checked)}
            />
            <span>Wireframe</span>
          </label>
        </div>
        {busy && <div className="busy-overlay" role="status">Processing file…</div>}
      </section>
      <RenderPanel studio={s} busy={busy} open={renderOpen} />
    </main>
    {error && <div className="error-banner" role="alert">
      <span>{error}</span>
      <button aria-label="Dismiss message" onClick={() => setError('')}><X size={17} /></button>
    </div>}
  </div>;
}
