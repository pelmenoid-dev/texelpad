import { useId, useRef } from 'react';
import { Check, ChevronDown, Keyboard, X } from 'lucide-react';
import type { Studio } from '../studio';
import { ActionMenu } from './ActionMenu';

const transforms = [
  ['G X 2', 'Move 2 units along X'],
  ['G Z -1', 'Move 1 unit along −Z'],
  ['S 0.5', 'Halve the size on all axes'],
  ['S Y 2', 'Double Y only, even with the lock on'],
  ['R 90', 'Turn 90° clockwise in this view'],
  ['R Y -45', 'Rotate −45° around the world Y axis']
];

const viewport = [
  ['Q', 'Return to paint'],
  ['W', 'Show move handles'],
  ['Delete', 'Remove the selected object'],
  ['F', 'Frame visible objects'],
  ['Num 1 / 3 / 7', 'Front / right / top'],
  ['Ctrl + Num 1 / 3 / 7', 'Back / left / bottom'],
  ['Num 5', 'Switch projection']
];

const painting = [
  ['B / E', 'Brush / eraser'],
  ['I / H', 'Eyedropper / orbit'],
  ['[ / ]', 'Brush size'],
  ['Wheel / + / −', 'Zoom the texture editor'],
  ['Middle drag', 'Pan the zoomed texture'],
  ['Home', 'Fit the texture in the editor'],
  ['Esc', 'Close the texture editor'],
  ['Ctrl + Z', 'Undo, including removal'],
  ['Ctrl + Shift + Z', 'Redo'],
  ['Ctrl + O / S', 'Open / save project']
];

function ShortcutList({ rows, sequence = false }: { rows: string[][]; sequence?: boolean }) {
  return <dl className={sequence ? 'shortcut-sequences' : 'shortcut-list'}>
    {rows.map(([keys, description]) => <div key={keys}>
      <dt>{(sequence ? keys.split(' ') : [keys]).map(key => <kbd key={key}>{key}</kbd>)}</dt>
      <dd>{description}</dd>
    </div>)}
  </dl>;
}

export function SettingsMenu({ studio, busy, onExpand }: {
  studio: Studio | null;
  busy: boolean;
  onExpand: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  return <>
    <ActionMenu
      label="Settings"
      className="settings-menu"
      trigger={<>Settings<ChevronDown size={14} /></>}
      disabled={busy}
      onOpen={onExpand}
      info="Material mode"
      actions={[{
        label: 'Color only',
        icon: <Check size={16} />,
        checked: studio?.materialMode === 'color',
        disabled: !studio,
        onSelect: () => studio?.setMaterialMode('color')
      }, {
        label: 'Full material',
        icon: <Check size={16} />,
        checked: studio?.materialMode === 'material',
        disabled: !studio,
        onSelect: () => studio?.setMaterialMode('material')
      }, {
        label: 'Shortcuts',
        icon: <Keyboard size={16} />,
        onSelect: () => {
          dialog.current?.showModal();
          dialog.current?.querySelector('.shortcut-body')?.scrollTo(0, 0);
        }
      }]}
    />
    <dialog ref={dialog} className="shortcut-dialog" aria-labelledby={id}
      onClick={event => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
      onKeyDown={event => {
        event.stopPropagation();
        if ((event.ctrlKey || event.metaKey) && ['s', 'o'].includes(event.key.toLowerCase())) event.preventDefault();
      }}>
      <header>
        <h2 id={id}>Shortcuts</h2>
        <button type="button" className="icon-button" aria-label="Close shortcuts" onClick={() => dialog.current?.close()}>
          <X size={18} />
        </button>
      </header>
      <div className="shortcut-body" tabIndex={0}>
        <h3>Object transforms</h3>
        <p>Type in order. <strong>Enter</strong> applies. <strong>Esc</strong> cancels.</p>
        <ShortcutList rows={transforms} sequence />
        <p>Use X, Y or Z to pick an axis. After G or S, move the pointer and click, or type a number.
          Both 0.5 and 0,5 work. Backspace deletes a digit.</p>
        <div className="shortcut-groups">
          <section>
            <h3>Viewport</h3>
            <ShortcutList rows={viewport} />
          </section>
          <section>
            <h3>Paint and project</h3>
            <ShortcutList rows={painting} />
          </section>
        </div>
      </div>
    </dialog>
  </>;
}
