import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Crosshair, FileWarning, GalleryHorizontal, LoaderCircle,
  Maximize, PanelsTopLeft, Presentation, RefreshCw, X } from 'lucide-react';
import useCardPreview from './useCardPreview.js';
import { api } from './board.js';
import { workspaceAPIPath } from './workspace-api.js';
import { readViewState, saveViewState } from './view-state.js';
import { presentationExtension } from './presentations.js';
import './presentation.css';

// The canvas stays mounted behind a tab or slideshow. Share page changes between
// the three views without recreating the React Flow nodes on every keystroke.
const decks = new Map();

function deckFor(id) {
  if (decks.has(id)) return decks.get(id);
  const listeners = new Set();
  const base = '/presentations/' + encodeURIComponent(id);
  let snapshot = { page: 1, count: 0, version: '', error: '', retry: 0 };
  let pending;
  function set(update) {
    snapshot = { ...snapshot, ...update };
    for (const listener of listeners) listener();
  }
  function load() {
    if (pending) return pending;
    if (snapshot.error) set({ error: '', retry: snapshot.retry + 1 });
    pending = api(base).then(({ count, version }) => {
      if (version === snapshot.version) return;
      // Only look up a saved page when a deck is actually displayed. An
      // externally edited presentation may now have fewer slides.
      const page = snapshot.version ? snapshot.page : readViewState('slide', id);
      set({ version, count, page: Number.isSafeInteger(page) && page > 0 ? Math.min(count, page) : 1 });
    }).catch(error => set({ error: error.message, version: '', count: 0 }))
      .finally(() => { pending = null; });
    return pending;
  }
  const store = {
    subscribe(callback) {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
        if (!listeners.size) decks.delete(id);
      };
    },
    snapshot: () => snapshot,
    load,
    go(page) {
      if (!snapshot.count || !Number.isInteger(page)) return;
      const next = Math.max(1, Math.min(page, snapshot.count));
      if (next === snapshot.page) return;
      set({ page: next });
      saveViewState('slide', id, next === 1 ? null : next);
    },
    src(page, preview = false) {
      const query = new URLSearchParams({ v: snapshot.version });
      if (preview) query.set('preview', '1');
      if (snapshot.retry) query.set('retry', snapshot.retry);
      return workspaceAPIPath(base + '/' + page + '?' + query);
    },
    async failed(url, preview) {
      const isCurrent = () => url === this.src(snapshot.page, preview);
      if (!isCurrent()) return;
      // A file replaced externally has a new version. Refresh once, then offer a manual retry.
      await load();
      if (isCurrent()) set({ error: 'Не удалось загрузить слайд.' });
    },
  };
  decks.set(id, store);
  return store;
}

function useDeck(node, active, revision, preview = false) {
  const store = deckFor(node.id);
  const state = useSyncExternalStore(store.subscribe, store.snapshot);
  useEffect(() => {
    if (!active) return;
    if (!preview) { store.load(); return; }
    // A quick pan over a folder should not start a batch of conversions.
    const timer = setTimeout(store.load, 165);
    return () => clearTimeout(timer);
  }, [store, active, node.path, revision, preview]);
  return { ...state, store };
}

function Action({ label, Icon, onClick, className = '', ...props }) {
  return (
    <button type="button" className={'icon-btn nodrag nopan ' + className} title={label} aria-label={label}
      onClick={event => { event.stopPropagation(); onClick(); }}
      onDoubleClick={event => event.stopPropagation()} {...props}>
      <Icon size={17} aria-hidden="true" />
    </button>
  );
}

function Slide({ deck: { store, page, count, error }, preview = false }) {
  const src = count && !error ? store.src(page, preview) : '';
  const [loaded, setLoaded] = useState('');
  if (error) return (
    <div className="presentation-error" role="alert">
      <FileWarning size={21} /><span title={error}>{error}</span>
      <Action label="Повторить загрузку" Icon={RefreshCw} onClick={store.load} />
    </div>
  );
  return <>
    {src && <img className="presentation-slide" alt={`Слайд ${page} из ${count}`} draggable={false}
      src={src} onLoad={() => setLoaded(src)} onError={() => store.failed(src, preview)} />}
    {(!src || src !== loaded) && <span className="presentation-loading" role="status">
      <LoaderCircle size={18} /><span>Загружаем слайд…</span>
    </span>}
  </>;
}

function Navigation({ deck: { store, page, count } }) {
  return (
    <div className="presentation-nav nodrag nopan" onClickCapture={event => {
      // Disabling the focused arrow on the first or last slide can drop
      // keyboard focus onto the body before the next navigation keystroke.
      const arrow = event.target.closest('button');
      if (arrow && ((page === 2 && arrow === event.currentTarget.firstElementChild)
          || (page === count - 1 && arrow === event.currentTarget.lastElementChild))) {
        event.currentTarget.closest('.presentation-reader')?.focus({ preventScroll: true });
      }
    }}>
      <Action Icon={ChevronLeft} label="Предыдущий слайд" onClick={() => store.go(page - 1)} disabled={page <= 1} />
      <span aria-live="polite">{page} <span>/</span> {count}</span>
      <Action Icon={ChevronRight} label="Следующий слайд" onClick={() => store.go(page + 1)} disabled={page >= count} />
    </div>
  );
}

export function PresentationCard({ data, selected, Card }) {
  const { node, placing, linkStart, openPresentation, openTab, presentationRevision } = data;
  const visible = useCardPreview(data, selected);
  const deck = useDeck(node, visible, presentationRevision, true);
  const format = presentationExtension(node.path).slice(1).toUpperCase();
  return (
    <Card node={node} selected={selected} linkStart={linkStart} Icon={Presentation} className="presentation-card"
      headingAction={!placing && <div className="presentation-actions">
        <Action Icon={PanelsTopLeft} label="Открыть в отдельной вкладке" onClick={() => openTab(node.id)} />
        <Action Icon={Maximize} label="На весь экран" onClick={() => openPresentation(node.id)} />
      </div>}>
      <div className="presentation-preview" title="Двойной щелчок — на весь экран">
        {visible ? <Slide deck={deck} preview /> : <Presentation size={28} aria-hidden="true" />}
      </div>
      <div className="presentation-caption">
        <span>{format}</span>
        {!placing && deck.count > 0 && !deck.error && <Navigation deck={deck} />}
      </div>
    </Card>
  );
}

function Filmstrip({ deck: { store, count, page } }) {
  // Limit thumbnails even when the source has hundreds of pages.
  const length = Math.min(7, count);
  const first = Math.max(1, Math.min(page - 3, count + 1 - length));
  return (
    <nav className="presentation-strip" aria-label="Миниатюры слайдов">
      {Array.from({ length }, (_, i) => first + i).map(n =>
        <button type="button" key={n} aria-label={`Перейти к слайду ${n}`} aria-current={page === n ? 'page' : undefined}
          onClick={() => store.go(n)}>
          <img alt="" src={store.src(n, true)} draggable={false} /><span>{n}</span>
        </button>)}
    </nav>
  );
}

function Reader({ node, revision, onExpand, onLocate, onClose, focused }) {
  const deck = useDeck(node, true, revision);
  const { store, page, count, error } = deck;
  const [strip, setStrip] = useState(false);
  const [idle, setIdle] = useState(false);
  const root = useRef(null);
  const timer = useRef(null);
  const touch = useRef(null);
  const swiped = useRef(false);
  const full = Boolean(onClose);
  const next = !error && page < count && store.src(page + 1);
  useEffect(() => {
    if (!next) return;
    const preload = new Image();
    const handle = setTimeout(() => { preload.src = next; }, 250);
    return () => clearTimeout(handle);
  }, [next]);

  function wake() {
    if (!full) return;
    setIdle(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setIdle(true), 2500);
  }

  useLayoutEffect(() => {
    const element = root.current;
    if (!full) {
      if (focused && !element.contains(document.activeElement)) element.focus({ preventScroll: true });
      return;
    }
    const dialog = element.parentElement;
    dialog.showModal();
    element.focus({ preventScroll: true });
    const changed = () => {
      if (!document.fullscreenElement && !document.webkitFullscreenElement) onClose();
    };
    document.addEventListener('fullscreenchange', changed);
    document.addEventListener('webkitfullscreenchange', changed);
    // The modal already fills the app if the host disallows native fullscreen.
    const request = element.requestFullscreen ?? element.webkitRequestFullscreen;
    try { request?.call(element)?.catch(() => {}); } catch { /* Window-only mode. */ }
    wake();
    return () => {
      clearTimeout(timer.current);
      document.removeEventListener('fullscreenchange', changed);
      document.removeEventListener('webkitfullscreenchange', changed);
      if (document.fullscreenElement === element) document.exitFullscreen().catch(() => {});
      else if (document.webkitFullscreenElement === element) document.webkitExitFullscreen?.();
      dialog.close();
    };
  }, [full, onClose, focused]);

  function keys(event) {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const command = event.key;
    if (full && command === 'Escape') onClose();
    else if (command === 'Home') store.go(1);
    else if (command === 'End') store.go(count);
    else if (['ArrowRight', 'ArrowDown', 'PageDown'].includes(command) || (command === ' ' && event.target.tagName !== 'BUTTON')) store.go(page + 1);
    else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(command)) store.go(page - 1);
    else if (event.code === 'KeyF' && !event.repeat) (onClose ?? onExpand)();
    else return;
    event.preventDefault();
    event.stopPropagation();
    wake();
  }

  function turn(event) {
    if (!full || error || !count || swiped.current) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    store.go(page + (event.clientX - bounds.left < bounds.width / 3 ? -1 : 1));
  }

  return (
    <div className={'presentation-reader ' + (full ? 'presentation-show' : 'presentation-tab')}
      ref={root} tabIndex={-1} data-idle={full && idle && !strip && !error && count > 0}
      onPointerMove={wake} onPointerDown={wake} onKeyDown={keys}>
      <div className="presentation-surface" onClick={turn}
        onPointerDown={event => {
          swiped.current = false;
          if (event.pointerType === 'touch') touch.current = event.clientX;
          root.current.focus({ preventScroll: true });
        }}
        onPointerUp={event => {
          if (event.pointerType !== 'touch' || touch.current === null) return;
          const dx = event.clientX - touch.current;
          touch.current = null;
          if (Math.abs(dx) > 48) {
            swiped.current = true;
            store.go(page + (dx > 0 ? -1 : 1));
          }
        }}>
        <Slide deck={deck} />
      </div>
      <header className="presentation-bar">
        <Presentation size={18} aria-hidden="true" /><strong title={node.path}>{node.title}</strong>
        {full
          ? <Action Icon={X} label="Закрыть показ" onClick={onClose} />
          : <>
            <Action Icon={Crosshair} label="Показать на канвасе" onClick={onLocate} />
            <Action Icon={Maximize} label="На весь экран" onClick={onExpand} />
          </>}
      </header>
      {count > 0 && !error && <footer className="presentation-tools">
        {strip && <Filmstrip deck={deck} />}
        <div className="presentation-controls">
          <Navigation deck={deck} />
          {count > 1 && <Action Icon={GalleryHorizontal} label="Лента слайдов" aria-pressed={strip}
            onClick={() => setStrip(value => !value)} />}
        </div>
      </footer>}
    </div>
  );
}

export function PresentationViewer({ node, onClose }) {
  return createPortal(
    <dialog className="presentation-viewer" aria-label={node.title} onCancel={event => { event.preventDefault(); onClose(); }}>
      <Reader node={node} onClose={onClose} />
    </dialog>, document.body);
}

export function PresentationTab(props) {
  return <Reader {...props} />;
}
