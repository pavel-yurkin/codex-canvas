import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, PanelsTopLeft, Plus } from 'lucide-react';
import './workspace-switcher.css';

export default function WorkspaceSwitcher({
  workspaces, activeId, onSwitch, onCreate, available, listError, onRetry,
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
    if (view === 'create') {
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
    if (view === 'create' || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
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

  async function create(event) {
    event.preventDefault();
    const title = name.trim();
    if (!title || pending.current) return;
    pending.current = true;
    setCreating(true);
    setError('');
    try {
      await onCreate(title);
      pending.current = false;
      close(true);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Не удалось создать канвас.');
      nameInput.current?.focus({ preventScroll: true });
    } finally {
      pending.current = false;
      setCreating(false);
    }
  }

  function blur(event) {
    const next = event.relatedTarget;
    if (next && !root.current?.contains(next) && !popup.current?.contains(next)) close();
  }

  return (
    <div ref={root} className="workspace-switcher" onKeyDown={navigate} onBlur={blur}>
      <button ref={trigger} type="button" className="workspace-switcher-trigger"
        aria-label={active ? 'Канвас «' + active.title + '»' : 'Выбрать канвас'}
        aria-expanded={Boolean(view)} aria-controls={view ? panelId : undefined}
        title={active?.root ?? 'Выбрать канвас'} onClick={() => view ? close() : setView('list')}>
        <PanelsTopLeft size={15} strokeWidth={1.8} aria-hidden="true" />
        <span>{active?.title ?? 'Канвасы'}</span>
        <ChevronDown className="workspace-switcher-chevron" size={14} aria-hidden="true" />
      </button>
      {view && createPortal(
        <div ref={popup} id={panelId} className="workspace-switcher-panel" role="region"
          aria-label={view === 'create' ? 'Новый канвас' : 'Канвасы'} tabIndex={-1}>
          {view === 'list' ? (
            <>
              {workspaces.length > 0 && (
                <ul className="workspace-switcher-list" aria-label="Список канвасов">
                  {workspaces.map(({ id, title, root }) => (
                    <li key={id}>
                      <button type="button" className="workspace-switcher-item" title={root}
                        aria-current={id === activeId ? 'true' : undefined}
                        onClick={() => { close(true); onSwitch(id); }}>
                        <PanelsTopLeft size={15} strokeWidth={1.75} aria-hidden="true" />
                        <span>{title}</span>
                        {id === activeId && <Check size={15} strokeWidth={2} aria-hidden="true" />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {listError ? (
                <div className="workspace-switcher-status">
                  <p role="status">{typeof listError === 'string' ? listError : 'Не удалось загрузить список канвасов.'}</p>
                  {onRetry && <button type="button" className="button outline" onClick={onRetry}>Повторить</button>}
                </div>
              ) : !available && <p className="workspace-switcher-status" role="status">Загружаем канвасы…</p>}
              {available && (
                <div className="workspace-switcher-actions">
                  <button type="button" className="workspace-switcher-item workspace-switcher-add" onClick={() => setView('create')}>
                    <Plus size={16} aria-hidden="true" /><span>Новый канвас</span>
                  </button>
                </div>
              )}
            </>
          ) : (
            <form className="workspace-switcher-form" onSubmit={create} aria-busy={creating}>
              <label htmlFor={nameId}>Название канваса</label>
              <input ref={nameInput} id={nameId} value={name} onChange={event => {
                setName(event.target.value);
                setError('');
              }} placeholder="Например, Работа" autoComplete="off" required readOnly={creating}
                aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} />
              {error && <p className="workspace-switcher-error" role="alert" id={errorId}>{error}</p>}
              <div className="workspace-switcher-form-actions">
                <button type="button" className="button outline" onClick={() => {
                  setName('');
                  setError('');
                  setView('list');
                }} disabled={creating}>Отмена</button>
                <button type="submit" className="button primary" disabled={!name.trim() || creating}>
                  {creating ? 'Создаём…' : 'Создать'}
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
