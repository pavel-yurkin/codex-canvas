import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChartNoAxesCombined, Check, ChevronDown, CornerLeftUp, Folder, FolderOpen, FolderTree, Plus, Trash2, FolderClosed } from 'lucide-react';
import { useFolderActions } from './useFolderActions.jsx';

function workspaceRows(workspaces) {
  const remaining = new Map(workspaces.map(item => [item.id, item]));
  const children = new Map();
  for (const item of remaining.values()) {
    const parentId = item.id !== 'default' && remaining.has(item.parentWorkspaceId) ? item.parentWorkspaceId : null;
    if (!children.has(parentId)) children.set(parentId, []);
    children.get(parentId).push(item);
  }

  const rows = [];
  function visit(root) {
    const pending = [{ workspace: root, depth: 0 }];
    while (pending.length) {
      const row = pending.pop();
      if (!remaining.delete(row.workspace.id)) continue;
      rows.push(row);
      const items = children.get(row.workspace.id) ?? [];
      for (let i = items.length - 1; i >= 0; i--) {
        pending.push({ workspace: items[i], parent: row.workspace, depth: row.depth + 1 });
      }
    }
  }

  for (const root of children.get(null) ?? []) visit(root);
  // A cycle has no root. Break one link so the boards remain reachable without a loop in Up.
  for (const item of remaining.values()) visit(item);
  return rows;
}

export default function WorkspaceSwitcher({
  workspaces, activeId, onSwitch, onCreate, onOpenFolder, onCloseFolder, onTrashFolder, onAddWorkspaceLink,
  listError, onRetry,
}) {
  const [open, setOpen] = useState(false);
  const { showForm, form, title, chooseFolder, nativePicker, pending, creating } = useFolderActions({
    onCreate, onOpenFolder, onDone: () => close(true),
  });
  const root = useRef(null);
  const trigger = useRef(null);
  const popup = useRef(null);
  const panelId = useId();
  // Keep old parent links navigable without suggesting the old implicit folder.
  const rows = useMemo(() => workspaceRows(workspaces.filter(item =>
    item.id !== 'default' || activeId === 'default' || workspaces.some(w => w.id === activeId && w.parentWorkspaceId === 'default')
  )), [workspaces, activeId]);
  const { workspace: active, parent } = rows.find(row => row.workspace.id === activeId) ?? {};
  const close = useCallback((restoreFocus = false) => {
    if (pending.current) return;
    setOpen(false);
    showForm(null);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }, [pending, showForm]);

  useLayoutEffect(() => {
    if (!open) return;
    const element = popup.current;
    const win = element.ownerDocument.defaultView;
    const doc = element.ownerDocument;

    function reposition() {
      const { left, bottom } = trigger.current.getBoundingClientRect();
      const margin = 10;
      const width = Math.min(280, win.innerWidth - 2 * margin);
      const x = Math.max(margin, Math.min(left, win.innerWidth - width - margin));
      const y = bottom + 7;
      element.style.left = x + 'px';
      element.style.top = y + 'px';
      element.style.width = width + 'px';
      element.style.maxHeight = Math.max(0, win.innerHeight - y - margin) + 'px';
    }

    function outside(event) {
      if (!root.current?.contains(event.target) && !element.contains(event.target)) close();
    }

    reposition();
    if (!title) {
      const focus = element.querySelector('[aria-current="true"]') ?? element.querySelector('button') ?? element;
      focus.focus();
    }
    doc.addEventListener('pointerdown', outside, true);
    win.addEventListener('resize', reposition);
    return () => {
      doc.removeEventListener('pointerdown', outside, true);
      win.removeEventListener('resize', reposition);
    };
  }, [close, open, title]);

  function navigate(event) {
    event.stopPropagation();
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      close(true);
      return;
    }
    if (form || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    if (!open && !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    if (!open) {
      setOpen(true);
      return;
    }
    const buttons = [...popup.current.querySelectorAll('button:not(:disabled)')];
    if (!buttons.length) return;
    const index = buttons.indexOf(event.target);
    const last = buttons.length - 1;
    const position = {
      ArrowDown: index === last ? 0 : index + 1,
      ArrowUp: index <= 0 ? last : index - 1,
      Home: 0,
      End: last,
    }[event.key];
    buttons[position]?.focus();
  }

  function blur(event) {
    const next = event.relatedTarget;
    if (next && !root.current?.contains(next) && !popup.current?.contains(next)) close();
  }

  return (
    <div ref={root} className={`workspace-switcher${parent ? ' workspace-switcher-nested' : ''}`} onKeyDown={navigate} onBlur={blur}>
      {parent && (
        <button type="button" className="workspace-switcher-parent" disabled={creating}
          aria-label={`К родительской доске «${parent.title}»`} title={`К родительской доске «${parent.title}»`}
          onClick={() => { close(); onSwitch(parent.id); }}>
          <CornerLeftUp size={15} aria-hidden="true" />
          <span>{parent.title}</span>
        </button>
      )}
      <button ref={trigger} type="button" className="workspace-switcher-trigger"
        aria-label={active ? 'Папка «' + active.title + '»' : 'Выбрать папку'}
        aria-expanded={open} aria-controls={open ? panelId : undefined}
        title={active?.root ?? 'Выбрать папку'} onClick={() => open ? close() : setOpen(true)}>
        <FolderOpen size={15} strokeWidth={1.8} aria-hidden="true" />
        <span>{active?.title ?? 'Папки'}</span>
        <ChevronDown className="workspace-switcher-chevron" size={14} aria-hidden="true" />
      </button>
      {open && createPortal(
        <div ref={popup} id={panelId} className="workspace-switcher-panel" role="region"
          aria-label={title ?? 'Папки'} aria-busy={creating} tabIndex={-1}>
          {form ?? (
            <>
              {workspaces.length > 0 && (
                <ul className="workspace-switcher-list" aria-label="Список папок">
                  {rows.map(({ workspace: { id, title, root }, depth }) => (
                    <li key={id} aria-level={depth + 1} style={{ paddingInlineStart: Math.min(depth, 7) * 16 }}>
                      <button type="button" className="workspace-switcher-item" title={root}
                        disabled={creating}
                        aria-current={id === activeId ? 'true' : undefined}
                        onClick={() => { close(true); onSwitch(id); }}>
                        {id === activeId ? <FolderOpen size={15} aria-hidden="true" /> : <Folder size={15} aria-hidden="true" />}
                        <span>{title}</span>
                        {id === activeId && <Check size={15} strokeWidth={2} aria-hidden="true" />}
                      </button>
                      {id !== 'default' && <button type="button" className="icon-btn workspace-trash" disabled={creating}
                        title="Удалить папку" aria-label={`Удалить папку «${title}»`}
                        onClick={() => { close(); onTrashFolder({ id, title, root }); }}>
                        <Trash2 size={15} aria-hidden="true" />
                      </button>}
                    </li>
                  ))}
                </ul>
              )}
              {listError && (
                <div className="workspace-switcher-status">
                  <p role="status">{typeof listError === 'string' ? listError : 'Не удалось загрузить список папок.'}</p>
                  {onRetry && <button type="button" className="button outline" onClick={onRetry}>Повторить</button>}
                </div>
              )}
              <div className="workspace-switcher-actions">
                <button type="button" className="workspace-switcher-item workspace-switcher-add" disabled={creating} onClick={chooseFolder}>
                  <FolderOpen size={16} aria-hidden="true" /><span>{creating ? 'Выбор папки…' : nativePicker ? 'Выбрать папку…' : 'Открыть папку'}</span>
                </button>
                <button type="button" className="workspace-switcher-item workspace-switcher-add" disabled={creating} onClick={() => showForm('create')}>
                  <Plus size={16} aria-hidden="true" /><span>Новая папка</span>
                </button>
                {onAddWorkspaceLink && (
                  <button type="button" className="workspace-switcher-item workspace-switcher-add" disabled={creating}
                    onClick={() => { close(true); onAddWorkspaceLink(); }}>
                    <FolderTree size={16} aria-hidden="true" /><span>Вложенная доска</span>
                  </button>
                )}
                <button type="button" className="workspace-switcher-item workspace-switcher-add" disabled={creating}
                  onClick={() => showForm('analytics')}>
                  <ChartNoAxesCombined size={16} aria-hidden="true" /><span>Пример аналитики</span>
                </button>
                <button type="button" className="workspace-switcher-item" disabled={creating}
                  onClick={() => { close(); onCloseFolder(); }}>
                  <FolderClosed size={16} aria-hidden="true" /><span>Закрыть папку</span>
                </button>
              </div>
            </>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}
