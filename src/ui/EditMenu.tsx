import { ChevronDown, Undo2, Redo2 } from 'lucide-react';
import type { Studio } from '../studio';
import { ActionMenu } from './ActionMenu';
export function EditMenu({
  studio: s,
  busy,
  onExpand
}: {
  studio: Studio | null;
  busy: boolean;
  onExpand: () => void;
}) {
  const undoRemoval = s?.nextRemoval('past');
  const redoRemoval = s?.nextRemoval('future');
  return <ActionMenu
    label="Edit"
    className="edit-menu"
    triggerClass="edit-menu-trigger"
    disabled={!s || busy}
    onOpen={onExpand}
    trigger={<>Edit<ChevronDown size={14} /></>}
    actions={[{
      label: undoRemoval ? 'Undo removal' : s?.mode === 'paint' ? 'Undo' : 'Undo transform',
      icon: <Undo2 size={16} />,
      shortcut: 'Ctrl+Z',
      disabled: !undoRemoval && !s?.editHistory.past.length,
      onSelect: () => s?.undo()
    }, {
      label: redoRemoval ? 'Redo removal' : s?.mode === 'paint' ? 'Redo' : 'Redo transform',
      icon: <Redo2 size={16} />,
      shortcut: 'Ctrl+Shift+Z',
      disabled: !redoRemoval && !s?.editHistory.future.length,
      onSelect: () => s?.redo()
    }]}
  />;
}
