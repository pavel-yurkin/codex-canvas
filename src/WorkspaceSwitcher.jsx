import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Folder, FolderOpen, Plus, Trash2 } from 'lucide-react';
import './workspace-switcher.css';

export default function WorkspaceSwitcher({
  workspaces, activeId, onSwitch, onCreate, onOpenFolder, onChooseFolder, onTrashFolder, available, listError, onRetry,
}) {
  const [view, setView] = useState(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const pending = useRef(false);
  const root = useRef(null);
  const trigger = useRef(null);
  const popup = useRef(null);
  const nameInput = useRef(null);
  const panelId = useId();
  const nameId = useId();
  const errorId = useId();
  const active = workspaces.find(workspace => workspace.id === activeId);
  const folderForm = view === 'folder';

  const close = useCallback((restoreFocus = false) => {
    if (pending.current) return;
    setView(null);
    setName('');
    setError('');
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    if (!view) return;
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
    if (view !== 'list') {
      nameInput.current?.focus({ preventScroll: true });
    } else {
      const focus = element.querySelector('[aria-current="true"]') ?? element.querySelector('button') ?? element;
      focus.focus();
    }
    doc.addEventListener('pointerdown', outside, true);
    win.addEventListener('resize', reposition);
    return () => {
      doc.removeEventListener('pointerdown', outside, true);
      win.removeEventListener('resize', reposition);
    };
  }, [available, close, view]);

  function navigate(event) {
    event.stopPropagation();
    if (event.key === 'Escape' && view) {
      event.preventDefault();
      close(true);
      return;
    }
    if ((view && view !== 'list') || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    if (!view && !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    if (!view) {
      setView('list');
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

  async function perform(action, message, closeOnSuccess = false, errorView = null) {
    if (pending.current) return;
    pending.current = true;
    setCreating(true);
    setError('');
    try {
      await action();
      if (closeOnSuccess) {
        pending.current = false;
        close(true);
      } else {
        nameInput.current?.focus({ preventScroll: true });
      }
    } catch (problem) {
      if (errorView) setView(errorView);
      setError(problem instanceof Error ? problem.message : message);
      nameInput.current?.focus({ preventScroll: true });
    } finally {
      pending.current = false;
      setCreating(false);
    }
  }

  function chooseFolder() {
    if (!onChooseFolder) {
      setView('folder');
      return;
    }
    perform(async () => {
      const path = await onChooseFolder();
      if (!path) return;
      setName(path);
      await onOpenFolder(path);
    }, 'Не удалось выбрать папку.', true, 'folder');
  }

  function submit(event) {
    event.preventDefault();
    if (!name.trim()) return;
    if (folderForm) perform(() => onOpenFolder(name.trim()), 'Не удалось открыть папку.', true);
    else perform(() => onCreate(name.trim()), 'Не удалось создать папку.', true);
  }

  function blur(event) {
    const next = event.relatedTarget;
    if (next && !root.current?.contains(next) && !popup.current?.contains(next)) close();
  }

  return (
    <div ref={root} className="workspace-switcher" onKeyDown={navigate} onBlur={blur}>
      <button ref={trigger} type="button" className="workspace-switcher-trigger"
        aria-label={active ? 'Папка «' + active.title + '»' : 'Выбрать папку'}
        aria-expanded={Boolean(view)} aria-controls={view ? panelId : undefined}
        title={active?.root ?? 'Выбрать папку'} onClick={() => view ? close() : setView('list')}>
        <FolderOpen size={15} strokeWidth={1.8} aria-hidden="true" />
        <span>{active?.title ?? 'Папки'}</span>
        <ChevronDown className="workspace-switcher-chevron" size={14} aria-hidden="true" />
      </button>
      {view && createPortal(
        <div ref={popup} id={panelId} className="workspace-switcher-panel" role="region"
          aria-label={folderForm ? 'Открыть папку' : view === 'create' ? 'Новая папка' : 'Папки'} aria-busy={creating} tabIndex={-1}>
          {view === 'list' ? (
            <>
              {workspaces.length > 0 && (
                <ul className="workspace-switcher-list" aria-label="Список папок">
                  {workspaces.map(({ id, title, root }) => (
                    <li key={id}>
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
              {listError ? (
                <div className="workspace-switcher-status">
                  <p role="status">{typeof listError === 'string' ? listError : 'Не удалось загрузить список папок.'}</p>
                  {onRetry && <button type="button" className="button outline" onClick={onRetry}>Повторить</button>}
                </div>
              ) : !available && <p className="workspace-switcher-status" role="status">Загружаем папки…</p>}
              {available && (
                <div className="workspace-switcher-actions">
                  <button type="button" className="workspace-switcher-item workspace-switcher-add" disabled={creating} onClick={chooseFolder}>
                    <FolderOpen size={16} aria-hidden="true" /><span>{creating ? 'Выбор папки…' : onChooseFolder ? 'Выбрать папку…' : 'Открыть папку'}</span>
                  </button>
                  <button type="button" className="workspace-switcher-item workspace-switcher-add" disabled={creating} onClick={() => setView('create')}>
                    <Plus size={16} aria-hidden="true" /><span>Новая папка</span>
                  </button>
                </div>
              )}
            </>
          ) : (
            <form className="workspace-switcher-form" onSubmit={submit} aria-busy={creating}>
              <label htmlFor={nameId}>{folderForm ? 'Путь к папке' : 'Название папки'}</label>
              <input ref={nameInput} id={nameId} value={name} onChange={event => {
                setName(event.target.value);
                setError('');
              }} placeholder={folderForm ? '/Users/…/Проект' : 'Например, Работа'} autoComplete="off" required readOnly={creating}
                aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} />
              {folderForm && onChooseFolder && (
                <button type="button" className="button outline" disabled={creating} onClick={chooseFolder}><FolderOpen size={15} aria-hidden="true" /> Выбрать папку…</button>
              )}
              {error && <p className="workspace-switcher-error" role="alert" id={errorId}>{error}</p>}
              <div className="workspace-switcher-form-actions">
                <button type="button" className="button outline" onClick={() => {
                  setName('');
                  setError('');
                  setView('list');
                }} disabled={creating}>Отмена</button>
                <button type="submit" className="button primary" disabled={!name.trim() || creating}>
                  {folderForm ? 'Открыть' : 'Создать'}
                </button>
              </div>
            </form>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}
