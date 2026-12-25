import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowRightLeft, Ellipsis, Eye, EyeOff, Pencil, Plus, Trash2 } from 'lucide-react';
import type { PaintObject } from '../paint-object';
import { readObjectFile } from '../project';
import type { Studio } from '../studio';
import { ActionMenu } from './ActionMenu';

type Replacement = {
  target: PaintObject;
  items: PaintObject[];
  fromProject: boolean;
};

function ReplaceDialog({ pending, onClose }: {
  pending: Replacement;
  onClose: (replacement: PaintObject | undefined, keepMaps: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(0);
  const [keepMaps, setKeepMaps] = useState(true);
  const { target, items, fromProject } = pending;
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="object-dialog" aria-labelledby="replace-title" aria-describedby="replace-description"
    onClose={e => onClose(e.currentTarget.returnValue === 'replace' ? items[index] : undefined, keepMaps)}>
    <form method="dialog">
      <h2 id="replace-title">Replace object</h2>
      <p id="replace-description">Replace <strong>{target.modelName}</strong>{items.length === 1
        ? <> with <strong>{items[0].modelName}</strong>?</> : ' with an object from this file.'}</p>
      {items.length > 1 && <label className="replacement-source">New object
        <select className="object-picker" value={index} onChange={e => setIndex(Number(e.target.value))}>
          {items.map((item, i) => <option key={item.model.uuid} value={i}>{i + 1}. {item.modelName}</option>)}
        </select>
      </label>}
      <fieldset className="replacement-maps" aria-label="Texture maps">
        <label>
          <input type="radio" name="maps" checked={keepMaps} onChange={() => setKeepMaps(true)} />
          Keep current maps
        </label>
        <label>
          <input type="radio" name="maps" checked={!keepMaps} onChange={() => setKeepMaps(false)} />
          {fromProject ? 'Use maps from project' : 'Start with blank maps'}
        </label>
      </fieldset>
      <div className="object-dialog-actions">
        <button className="button" type="button" onClick={() => dialog.current?.close()}>Cancel</button>
        <button className="button primary" type="submit" value="replace">Replace</button>
      </div>
    </form>
  </dialog>;
}

function ObjectName({ item, studio, editing, onFinish }: {
  item: PaintObject;
  studio: Studio;
  editing: boolean;
  onFinish: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  if (editing) return <input className="object-name" autoFocus aria-label="Object name"
    defaultValue={item.modelName} maxLength={1024} spellCheck={false}
    onFocus={e => e.currentTarget.select()}
    onBlur={e => {
      studio.renameObject(item, e.currentTarget.value);
      onFinish();
    }}
    onKeyDown={e => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        if (e.key === 'Escape') e.currentTarget.value = item.modelName;
        e.currentTarget.blur();
        requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
      } else if ((e.ctrlKey || e.metaKey) && ['s', 'o'].includes(e.key.toLowerCase())) {
        e.currentTarget.blur();
      }
    }}
  />;
  return <button ref={button} className="object-select" type="button" aria-pressed={studio.current === item}
    title={`${item.modelName} · ${item.triangles.toLocaleString('en-US')} ${item.triangles === 1 ? 'triangle' : 'triangles'}`}
    onClick={() => studio.selectObject(item)}>
    <span>{item.modelName}</span>
  </button>;
}

type ObjectListProps = {
  studio: Studio;
  busy: boolean;
  run: (task: () => Promise<void>) => Promise<void>;
  onAdd: () => void;
  onExpand: () => void;
};

export function ObjectList({ studio, busy, run, onAdd, onExpand }: ObjectListProps) {
  const section = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const targetId = useRef('');
  const [renaming, setRenaming] = useState<PaintObject | null>(null);
  const [pendingReplacement, setPendingReplacement] = useState<Replacement | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<PaintObject | null>(null);

  const finishReplacement = (replacement: PaintObject | undefined, keepMaps: boolean) => {
    if (!pendingReplacement) return;
    const { items, target } = pendingReplacement;
    setPendingReplacement(null);
    const index = studio.objects.indexOf(target);
    void run(async () => {
      try {
        if (replacement) studio.replaceObject(target, replacement, keepMaps);
      } finally {
        for (const item of items) if (!studio.objects.includes(item)) item.dispose();
      }
    }).then(() => requestAnimationFrame(() => {
      const row = list.current?.children[index];
      row?.querySelector<HTMLButtonElement>('.object-options')?.focus({ preventScroll: true });
    }));
  };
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
        return <div className={`object-row${selected ? ' selected' : ''}`} key={item.model.uuid} data-visible={visible}>
          <ObjectName studio={studio} item={item} editing={renaming === item} onFinish={() => setRenaming(null)} />
          <button className="object-visibility" type="button" aria-label={action} title={action}
            onClick={() => studio.setVisible(item, !visible)}>
            {visible ? <Eye size={14} /> : <EyeOff size={14} />}
          </button>
          <ActionMenu label={`Actions for ${item.modelName}`} triggerClass="object-options" title="Object actions"
            trigger={<Ellipsis size={16} />} alignEnd disabled={busy} onOpen={onExpand}
            actions={[{
              label: 'Rename', icon: <Pencil size={16} />,
              onSelect: () => setRenaming(item)
            }, {
              label: 'Replace', icon: <ArrowRightLeft size={16} />,
              onSelect: () => {
                targetId.current = item.model.uuid;
                fileInput.current?.click();
              }
            }, {
              label: 'Remove', icon: <Trash2 size={16} />, destructive: true,
              onSelect: () => setPendingRemoval(item)
            }]}
          />
        </div>;
      })}
    </div>}
    <input ref={fileInput} className="file-input" aria-label="Replacement file" type="file" accept=".obj,.fbx,.pxwork"
      onChange={e => {
        const file = e.currentTarget.files?.[0];
        const item = studio.objects.find(o => o.model.uuid === targetId.current);
        e.currentTarget.value = '';
        targetId.current = '';
        if (file && item) void run(async () => {
          const source = await readObjectFile(file);
          setPendingReplacement({ target: item, ...source });
        });
      }}
    />
    {pendingReplacement && <ReplaceDialog pending={pendingReplacement} onClose={finishReplacement} />}
    {pendingRemoval && <dialog ref={dialog} className="object-dialog" aria-labelledby="remove-title"
      aria-describedby="remove-description" onClose={() => setPendingRemoval(null)}>
      <h2 id="remove-title">Remove object?</h2>
      <p id="remove-description">This will remove <strong>{pendingRemoval.modelName}</strong> and its maps from the scene. Press Ctrl+Z to undo.</p>
      <div className="object-dialog-actions">
        <button className="button" type="button" onClick={() => dialog.current?.close()}>Cancel</button>
        <button className="button remove-confirm" type="button" onClick={remove}>Remove</button>
      </div>
    </dialog>}
  </section>;
}
