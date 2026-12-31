import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft, ChartNoAxesCombined, Check, ChevronDown, ChevronRight, Eye, EyeOff, Folder, FolderClosed,
  FolderOpen, FolderTree, LayoutDashboard, MoreHorizontal, Plus, Trash2,
} from 'lucide-react';
import { useFolderActions } from './useFolderActions.jsx';
import { hiddenFoldersKey, readHiddenFolders, setFolderHidden, workspaceFolderTree, workspaceMenu } from './workspace-menu.js';
import { workspaceCatalog } from './workspace-api.js';
import { isWindows, recycleBin } from './platform.js';

function FolderActions({ folder, hidden, back, onVisibility, onTrash }) {
  return (
    <div className="workspace-folder-actions">
      <button type="button" className="workspace-switcher-item" onClick={back} aria-label="Назад к списку папок">
        <ArrowLeft size={15} aria-hidden="true" />
        <span>{folder ? folder.title : 'Скрытые папки'}</span>
      </button>
      {folder ? <>
        <p>{folder.root}</p>
        <button type="button" className="workspace-switcher-item" onClick={() => onVisibility(folder.id, true)}>
          <EyeOff size={16} aria-hidden="true" /> Убрать из списка
        </button>
        <p>Файлы, доски и чаты останутся на месте.</p>
        {folder.id !== 'default' && <button type="button" className="workspace-switcher-item workspace-trash"
          onClick={() => onTrash(folder)}>
          <Trash2 size={16} aria-hidden="true" /> В {recycleBin}…
        </button>}
      </> : <>
        <p>Выбери папку, чтобы вернуть её в список.</p>
        <ul className="workspace-switcher-list" aria-label="Скрытые папки">
          {hidden.map(item => (
            <li key={item.id}>
              <button type="button" className="workspace-switcher-item" title={item.root}
                aria-label={`Вернуть в список «${item.title}»`} onClick={() => onVisibility(item.id, false)}>
                <Eye size={16} aria-hidden="true" /><span>{item.title}</span>
              </button>
            </li>
          ))}
        </ul>
      </>}
    </div>
  );
}

export default function WorkspaceSwitcher({
  workspaces, activeId, onSwitch, onCreate, onOpenFolder, onOpenSubfolder, onCloseFolder, onTrashFolder, onAddWorkspaceLink,
  listError, onRetry, backFolder, backLabel, onBack,
}) {
  const [open, setOpen] = useState(false);
  const [hiddenIds, setHiddenIds] = useState(readHiddenFolders);
  const [actionsId, setActionsId] = useState(null);
  const [showHidden, setShowHidden] = useState(false);
  const [discovered, setDiscovered] = useState(new Map());
  const [branchOverrides, setBranchOverrides] = useState(new Map());
  const browse = useRef(null);
  const { showForm, form, title, chooseFolder, nativePicker, pending, creating } = useFolderActions({
    onCreate, onOpenFolder, onDone: () => close(true),
  });
  const root = useRef(null);
  const trigger = useRef(null);
  const popup = useRef(null);
  const panelId = useId();
  const { active, hidden } = useMemo(() =>
    workspaceMenu(workspaces, activeId, hiddenIds), [workspaces, activeId, hiddenIds]);
  const { mainRow, rows, activeBranch } = useMemo(() =>
    workspaceFolderTree(workspaces, activeId, hiddenIds, discovered), [workspaces, activeId, hiddenIds, discovered]);
  const visible = useMemo(() => {
    const expanded = new Set();
    return rows.flatMap(row => {
      if (row.parentId && !expanded.has(row.parentId)) return [];
      const open = branchOverrides.get(row.id) ?? activeBranch.has(row.id);
      if (open) expanded.add(row.id);
      return [{ ...row, open }];
    });
  }, [rows, activeBranch, branchOverrides]);
  const folder = actionsId && workspaces.find(item => item.id === actionsId);
  const managing = Boolean(folder || (showHidden && hidden.length));
  const returnFocus = useRef(null);
  const back = useCallback(() => {
    setActionsId(null);
    setShowHidden(false);
  }, []);

  function changeVisibility(id, hide) {
    setHiddenIds(setFolderHidden(id, hide));
    returnFocus.current = hide ? null : id;
    back();
  }

  function openMenu() {
    browse.current?.controller.abort();
    browse.current = { controller: new AbortController(), pending: new Set() };
    setBranchOverrides(new Map());
    setDiscovered(new Map());
    setOpen(true);
  }

  const close = useCallback((restoreFocus = false) => {
    if (pending.current) return;
    browse.current?.controller.abort();
    setOpen(false);
    returnFocus.current = null;
    back();
    showForm(null);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }, [pending, showForm, back]);

  useEffect(() => () => browse.current?.controller.abort(), []);
  useEffect(() => {
    if (!open || managing || form || !browse.current || !onOpenSubfolder) return;
    const { pending, controller: { signal } } = browse.current;
    for (const row of visible) {
      if (!row.open || !row.scope || discovered.has(row.id) || pending.has(row.id)) continue;
      pending.add(row.id);
      const query = row.path ? '?' + new URLSearchParams({ path: row.path }) : '';
      workspaceCatalog(undefined, '/' + encodeURIComponent(row.scope) + '/folders' + query, 'GET', signal).then(
        ({ folders }) => { if (!signal.aborted) setDiscovered(current => new Map(current).set(row.id, folders)); },
        () => { if (!signal.aborted) setDiscovered(current => new Map(current).set(row.id, null)); },
      ).finally(() => pending.delete(row.id));
    }
  }, [open, managing, form, visible, discovered, onOpenSubfolder]);

  useLayoutEffect(() => {
    if (!open) return;
    setHiddenIds(readHiddenFolders());
    function sync(event) {
      if (!event.key || event.key === hiddenFoldersKey) setHiddenIds(readHiddenFolders());
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [open]);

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
      const restored = !managing && returnFocus.current
        ? [...element.querySelectorAll('[data-folder]')].find(item => item.dataset.folder === returnFocus.current)
        : null;
      if (!managing) returnFocus.current = null;
      const focus = restored ?? element.querySelector('[aria-current="true"]') ?? element.querySelector('button') ?? element;
      focus.focus();
    }
    doc.addEventListener('pointerdown', outside, true);
    win.addEventListener('resize', reposition);
    return () => {
      doc.removeEventListener('pointerdown', outside, true);
      win.removeEventListener('resize', reposition);
    };
  }, [close, open, title, managing]);

  function navigate(event) {
    event.stopPropagation();
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      if (managing) back();
      else close(true);
      return;
    }
    if (form || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    if (!open && !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    if (!open) {
      openMenu();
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

  function renderRow(row) {
    const { workspace: { id, title, root }, depth, open } = row;
    const active = id === activeId;
    const canExpand = row.hasChildren || discovered.get(row.id)?.length !== 0;
    const Icon = depth === 0 ? LayoutDashboard : active ? FolderOpen : Folder;
    return (
      <li key={row.id} aria-level={depth + 1} style={{ paddingInlineStart: Math.min(depth, 7) * 16 }}>
        {canExpand ? <button type="button" className="icon-btn workspace-folder-toggle" disabled={creating}
          aria-expanded={open} aria-label={`${open ? 'Свернуть' : 'Развернуть'} «${title}»`}
          onClick={() => {
            if (!open && discovered.get(row.id) === null) {
              setDiscovered(current => { const next = new Map(current); next.delete(row.id); return next; });
            }
            setBranchOverrides(current => new Map(current).set(row.id, !open));
          }}><ChevronRight size={14} aria-hidden="true" /></button> : <span className="workspace-folder-toggle" />}
        <button type="button" className="workspace-switcher-item" title={root} data-folder={id}
          disabled={creating} aria-current={active ? 'true' : undefined}
          onClick={() => {
            close(true);
            if (id) onSwitch(id);
            else onOpenSubfolder(root);
          }}>
          <Icon size={15} aria-hidden="true" /><span>{title}</span>
          {active && <Check size={15} strokeWidth={2} aria-hidden="true" />}
        </button>
        {id && <button type="button" className="icon-btn workspace-folder-more" disabled={creating}
          title="Действия с папкой" aria-label={`Действия с папкой «${title}»`}
          onClick={() => { returnFocus.current = id; setActionsId(id); }}>
          <MoreHorizontal size={16} aria-hidden="true" />
        </button>}
      </li>
    );
  }

  const primary = mainRow && visible.find(row => row.id === mainRow.id);
  const children = primary ? visible.filter(row => row.root === primary.id && row.id !== primary.id) : [];
  const others = primary ? visible.filter(row => row.root !== primary.id) : visible;

  return (
    <div ref={root} className={`workspace-switcher${backFolder ? ' workspace-switcher-nested' : ''}`} onKeyDown={navigate} onBlur={blur}>
      {backFolder && (
        <button type="button" className="workspace-switcher-parent" disabled={creating}
          aria-label={backLabel} title={backLabel}
          onClick={() => { close(); onBack(); }}>
          <ArrowLeft size={15} aria-hidden="true" />
          <span>{backFolder.title}</span>
        </button>
      )}
      <button ref={trigger} type="button" className="workspace-switcher-trigger"
        aria-label={active ? 'Папка «' + active.title + '»' : 'Выбрать папку'}
        aria-expanded={open} aria-controls={open ? panelId : undefined}
        title={active?.root ?? 'Выбрать папку'} onClick={() => open ? close() : openMenu()}>
        <FolderOpen size={15} strokeWidth={1.8} aria-hidden="true" />
        <span>{active?.title ?? 'Папки'}</span>
        <ChevronDown className="workspace-switcher-chevron" size={14} aria-hidden="true" />
      </button>
      {open && createPortal(
        <div ref={popup} id={panelId} className="workspace-switcher-panel" role="region"
          aria-label={managing ? (folder?.title ?? 'Скрытые папки') : title ?? 'Папки'} aria-busy={creating} tabIndex={-1}>
          {managing ? (
            <FolderActions folder={folder} hidden={hidden} back={back} onVisibility={changeVisibility}
              onTrash={item => { close(); onTrashFolder(item); }} />
          ) : form ?? (
            <>
              {primary && <div className="workspace-primary">
                <div className="workspace-group-label">Основная доска</div>
                <ul className="workspace-switcher-list" aria-label="Основная доска">{renderRow(primary)}</ul>
              </div>}
              {(children.length > 0 || others.length > 0) && <ul className="workspace-switcher-list" aria-label="Список папок">
                {children.map(renderRow)}
                {primary && others.length > 0 && <li className="workspace-group-label">Другие доски</li>}
                {others.map(renderRow)}
              </ul>}
              {listError && (
                <div className="workspace-switcher-status">
                  <p role="status">{typeof listError === 'string' ? listError : 'Не удалось загрузить список папок.'}</p>
                  {onRetry && <button type="button" className="button outline" onClick={onRetry}>Повторить</button>}
                </div>
              )}
              <div className="workspace-switcher-actions">
                {hidden.length > 0 && (
                  <button type="button" className="workspace-switcher-item" disabled={creating}
                    onClick={() => setShowHidden(true)}>
                    <EyeOff size={16} aria-hidden="true" /><span>Скрытые папки · {hidden.length}</span>
                  </button>
                )}
                <button type="button" className="workspace-switcher-item workspace-switcher-add" disabled={creating} onClick={chooseFolder}>
                  <FolderOpen size={16} aria-hidden="true" /><span>{creating ? 'Выбор папки…' : nativePicker ? 'Выбрать папку…' : 'Открыть папку'}</span>
                </button>
                {isWindows && <button type="button" className="workspace-switcher-item workspace-switcher-add" onClick={() => showForm('folder')}>
                  <span>Ввести путь</span>
                </button>}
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
