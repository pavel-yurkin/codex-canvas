import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Layers, LocateFixed, Pin, PinOff, RefreshCw, X } from 'lucide-react';
import ChatImage, { chatImageUrl } from './ChatImage.jsx';
import { isPresentation } from './presentations.js';
import { isSpreadsheet } from './spreadsheets.js';
import { independentWorkspaceWindow, workspaceAPIPath, workspaceNavigationURL } from './workspace-api.js';
import './pinned-item.css';

const storageKey = 'orbiwise-floating-pin';
const PinnedItemContext = createContext(null);
const pendingLegacyBoards = new Map();
const BoardMarkdown = lazy(() => import('./BoardMarkdown.jsx'));
const PinnedDocumentPreview = lazy(() => import('./PinnedDocumentPreview.jsx'));
export const pinItemLabel = 'Закрепить поверх Orbiwise';
export const unpinItemLabel = 'Открепить панель';

const pinKey = ({ workspaceId, nodeId }) => `${workspaceId}:${nodeId}`;
const pinStorage = () => independentWorkspaceWindow ? sessionStorage : localStorage;

function freeSlot(slots) {
  let slot = 0;
  while (slots.has(slot)) slot++;
  return slot;
}

function readPins() {
  try {
    const saved = JSON.parse(pinStorage().getItem(storageKey));
    const pins = new Map();
    const slots = new Set();
    for (const entry of Array.isArray(saved) ? saved : [saved]) {
      if (typeof entry?.workspaceId !== 'string' || !/^[a-z\d-]+$/i.test(entry.workspaceId)
        || typeof entry.nodeId !== 'string' || !/^[\w-]{1,128}$/.test(entry.nodeId) || pins.has(pinKey(entry))) continue;
      const { workspaceId, nodeId } = entry;
      const { left, top } = entry.position ?? {};
      const slot = Number.isSafeInteger(entry.slot) && entry.slot >= 0 && !slots.has(entry.slot) ? entry.slot : freeSlot(slots);
      slots.add(slot);
      pins.set(pinKey(entry), { workspaceId, nodeId, slot,
        title: typeof entry.title === 'string' ? entry.title : '',
        workspaceTitle: typeof entry.workspaceTitle === 'string' ? entry.workspaceTitle : '',
        position: Number.isFinite(left) && Number.isFinite(top) ? { left, top } : null });
    }
    return [...pins.values()];
  } catch { return []; }
}

export function usePinnedItem() {
  return useContext(PinnedItemContext);
}

export function PinnedItemProvider({ children, workspaces }) {
  const [pins, setPins] = useState(readPins);
  const [pickerOpen, setPickerOpen] = useState(false);
  const locateSource = useRef(null);
  const current = useRef(pins);
  const [viewport, setViewport] = useState(readViewport);
  const layers = new Map(pins.map((pin, index) => [pinKey(pin), index]));

  const updatePins = useCallback(next => {
    current.current = next;
    try {
      const storage = pinStorage();
      if (next.length) storage.setItem(storageKey, JSON.stringify(next));
      else storage.removeItem(storageKey);
    } catch { /* Pinning still works until the page leaves this folder. */ }
    setPins(next);
  }, []);

  useEffect(() => {
    const resize = () => setViewport(readViewport());
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  const updatePin = useCallback((key, change) => {
    const previous = current.current;
    const entry = previous.find(pin => pinKey(pin) === key);
    if (!entry) return;
    const next = change(entry);
    if (next !== entry) updatePins(previous.map(pin => pin === entry ? next : pin));
  }, [updatePins]);

  const updateTitle = useCallback((key, title) => {
    updatePin(key, pin => typeof title === 'string' && pin.title !== title ? { ...pin, title } : pin);
  }, [updatePin]);

  function removePin(key) {
    updatePins(current.current.filter(pin => pinKey(pin) !== key));
  }

  function raisePin(key) {
    const previous = current.current;
    if (!previous.length || pinKey(previous.at(-1)) === key) return;
    const entry = previous.find(pin => pinKey(pin) === key);
    if (entry) updatePins([...previous.filter(pin => pin !== entry), entry]);
  }

  function togglePin(workspaceId, nodeId, workspaceTitle, title) {
    const entry = { workspaceId, nodeId, workspaceTitle, title, position: null };
    const key = pinKey(entry);
    const previous = current.current;
    if (previous.some(pin => pinKey(pin) === key)) return removePin(key);
    const slot = freeSlot(new Set(previous.map(pin => pin.slot)));
    updatePins([...previous, { ...entry, slot }]);
  }

  const workspaceTitle = pin => workspaces?.find(item => item.id === pin.workspaceId)?.title || pin.workspaceTitle;
  return <PinnedItemContext.Provider value={{ pins, togglePin, locateSource }}>
    {children}
    {pins.length > 0 && <div className="pinned-panel-layer">
      {[...pins].sort((a, b) => a.slot - b.slot).map(pin => {
        const key = pinKey(pin);
        const layer = layers.get(key);
        return <PinnedPanel key={key} pin={pin} workspaceTitle={workspaceTitle(pin)} layer={layer}
          active={layer === pins.length - 1} placement={pinPlacement(pin.slot, viewport)}
          onActivate={() => raisePin(key)} onTitle={updateTitle}
          onShowPicker={pins.length > 1 ? () => setPickerOpen(true) : null}
          onUnpin={() => removePin(key)} onPosition={position => updatePin(key, entry => ({ ...entry, position }))}
          onLocate={() => {
            if (locateSource.current) locateSource.current(pin.workspaceId, pin.nodeId);
            else location.replace(workspaceNavigationURL(pin.workspaceId, pin.nodeId));
          }} />;
      })}
    </div>}
    {pickerOpen && <PinnedPanelPicker pins={pins} workspaceTitle={workspaceTitle} onClose={() => setPickerOpen(false)}
      onSelect={key => {
        raisePin(key);
        setPickerOpen(false);
        requestAnimationFrame(() => document.getElementById('pinned-panel-' + key)
          ?.querySelector('.pinned-panel-grip')?.focus({ preventScroll: true }));
      }} />}
  </PinnedItemContext.Provider>;
}

function readViewport() {
  return { width: window.innerWidth, height: window.innerHeight };
}

function pinPlacement(slot, { width, height }) {
  const left = width <= 580 ? 8 : 16;
  const top = width <= 580 ? 76 : 96;
  const columnWidth = Math.min(440, width - 16) + 12;
  const columns = Math.max(1, Math.floor((width - left + 4) / columnWidth));
  const rows = Math.max(1, Math.floor((height - top - 160) / 52) + 1);
  const cell = slot % (columns * rows);
  return { left: left + (cell % columns) * columnWidth, top: top + Math.floor(cell / columns) * 52 };
}

function PinnedPanelPicker({ pins, workspaceTitle, onClose, onSelect }) {
  const dialog = useRef(null);
  useEffect(() => { dialog.current.showModal(); }, []);
  return <dialog ref={dialog} className="name-dialog pinned-panel-picker" aria-label="Закреплённые карточки"
    onClose={onClose} onClick={event => { if (event.target === event.currentTarget) dialog.current.close(); }}>
    <div className="dialog-head">
      <h2>Закреплённые карточки</h2>
      <button className="icon-btn" type="button" title="Закрыть список" aria-label="Закрыть список"
        onClick={() => dialog.current.close()}><X size={16} aria-hidden="true" /></button>
    </div>
    <ul>
      {[...pins].reverse().map(pin => <li key={pinKey(pin)}>
        <button type="button" onClick={() => { dialog.current.close(); onSelect(pinKey(pin)); }}>
          <strong>{pin.title || 'Закреплённая карточка'}</strong>
          {workspaceTitle(pin) && <small>{workspaceTitle(pin)}</small>}
        </button>
      </li>)}
    </ul>
  </dialog>;
}

function clampPosition(left, top, rect) {
  return {
    left: Math.max(8, Math.min(left, window.innerWidth - rect.width - 8)),
    top: Math.max(8, Math.min(top, window.innerHeight - Math.max(rect.height, 56) - 8)),
  };
}

async function loadPinnedNode(request, workspaceId, id, signal) {
  try { return await request('/nodes/' + id, signal); }
  catch (error) {
    // The desktop launcher can keep an earlier API process running after a frontend update.
    if (error.status !== 404 || error.message !== 'Запрос не найден.') throw error;
    signal.throwIfAborted();
    let pending = pendingLegacyBoards.get(workspaceId);
    if (!pending) {
      pending = request('/board').finally(() => pendingLegacyBoards.delete(workspaceId));
      pendingLegacyBoards.set(workspaceId, pending);
    }
    const board = await pending;
    signal.throwIfAborted();
    const node = board.nodes.find(item => encodeURIComponent(item.id) === id);
    if (!node) throw new Error('Исходная карточка недоступна.');
    return node;
  }
}

function PinnedPanel({ pin, workspaceTitle, placement, layer, active, onActivate, onTitle, onShowPicker, onUnpin, onPosition, onLocate }) {
  const panel = useRef(null);
  const drag = useRef(null);
  const [position, setPosition] = useState(pin.position);
  const [revision, setRevision] = useState(0);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const key = pinKey(pin);
  const shownAt = position ?? placement;
  const wasActive = useRef(active);
  const resource = useCallback(path => workspaceAPIPath(path, pin.workspaceId), [pin.workspaceId]);
  const request = useCallback(async (path, signal, method = 'GET') => {
    const body = method === 'POST' ? { headers: { 'Content-Type': 'application/json' }, body: '{}' } : {};
    const response = await fetch(resource(path), { signal, method, ...body });
    const result = await response.json();
    if (!response.ok) {
      throw Object.assign(new Error(result.message || 'Не удалось прочитать карточку.'), { status: response.status });
    }
    return result;
  }, [resource]);

  useEffect(() => {
    const element = panel.current;
    function resize() {
      const rect = element.getBoundingClientRect();
      setPosition(current => {
        if (!current) return null;
        const next = clampPosition(current.left, current.top, rect);
        return next.left === current.left && next.top === current.top ? current : next;
      });
    }
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    window.addEventListener('resize', resize);
    return () => { observer.disconnect(); window.removeEventListener('resize', resize); };
  }, []);

  useEffect(() => {
    const becameActive = active && !wasActive.current;
    wasActive.current = active;
    if (!active) return;
    const refresh = () => { if (!document.hidden) setRevision(current => current + 1); };
    if (becameActive) refresh();
    const timer = setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [active]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const id = encodeURIComponent(pin.nodeId);
    async function load() {
      try {
        let node = await loadPinnedNode(request, pin.workspaceId, id, signal);
        let content;
        if (node.kind === 'markdown' || (node.kind === 'chat' && node.archived && node.artifactPath)) {
          content = await request('/markdown/' + id, signal);
        } else if (node.kind === 'link') {
          content = await request(`/nodes/${id}/link-preview`, signal).catch(() => null);
        } else if (node.kind === 'chat' && node.deferredHistory) {
          node = await request(`/chat/${id}/history`, signal, 'POST');
        }
        if (!signal.aborted) {
          setPreview({ node, content });
          setError('');
          onTitle(key, node.title);
        }
      } catch (failure) {
        if (!signal.aborted) setError(failure.message);
      }
    }
    load();
    return () => controller.abort();
  }, [key, pin.workspaceId, pin.nodeId, request, revision, onTitle]);

  function startDrag(event) {
    if (event.button !== 0 || !event.isPrimary) return;
    const rect = panel.current.getBoundingClientRect();
    drag.current = { id: event.pointerId, x: event.clientX - rect.left, y: event.clientY - rect.top };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event) {
    if (drag.current?.id !== event.pointerId) return;
    const rect = panel.current.getBoundingClientRect();
    const position = clampPosition(event.clientX - drag.current.x, event.clientY - drag.current.y, rect);
    drag.current.position = position;
    setPosition(position);
  }

  function endDrag(event) {
    if (drag.current?.id !== event.pointerId) return;
    const { position } = drag.current;
    drag.current = null;
    if (position) onPosition(position);
  }

  const title = preview?.node.title || pin.title || 'Закреплённая карточка';
  return <section ref={panel} id={'pinned-panel-' + key} className="pinned-panel" aria-label="Закреплённая карточка"
    style={{ ...shownAt, zIndex: layer, '--pin-top': `${shownAt.top}px` }} onPointerDownCapture={onActivate} onFocusCapture={onActivate}>
    <header className="pinned-panel-header">
      <div className="pinned-panel-grip" tabIndex={-1} onPointerDown={startDrag} onPointerMove={moveDrag}
        onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}>
        <Pin size={16} aria-hidden="true" />
        <div className="pinned-panel-heading"><strong title={title}>{title}</strong>
          {workspaceTitle && <small title={workspaceTitle}>{workspaceTitle}</small>}</div>
      </div>
      {onShowPicker && <button className="icon-btn" type="button" title="Закреплённые карточки" aria-label="Закреплённые карточки"
        aria-haspopup="dialog" onClick={onShowPicker}><Layers size={15} aria-hidden="true" /></button>}
      <button className="icon-btn" type="button" title="Обновить карточку" aria-label="Обновить карточку"
        onClick={() => setRevision(current => current + 1)}><RefreshCw size={15} aria-hidden="true" /></button>
      <button className="icon-btn" type="button" title="Показать на канвасе" aria-label="Показать на канвасе"
        disabled={!preview || Boolean(error)} onClick={onLocate}><LocateFixed size={16} aria-hidden="true" /></button>
      <button className="icon-btn" type="button" title={unpinItemLabel} aria-label={unpinItemLabel}
        onClick={onUnpin}><PinOff size={16} aria-hidden="true" /></button>
    </header>
    <div className="pinned-panel-body" tabIndex={0}>
      <Suspense fallback={<p role="status">Загружаем…</p>}>
        {error ? <p role="status">{error}</p> : preview ? <PinnedContent {...preview} workspace={pin.workspaceId}
          resource={resource} request={request} revision={revision} /> : <p role="status">Загружаем карточку…</p>}
      </Suspense>
    </div>
  </section>;
}

function PinnedContent({ node, content, workspace, resource, request, revision }) {
  if (isSpreadsheet(node) || isPresentation(node)) return <PinnedDocumentPreview {...{ node, resource, request, revision }} />;
  const nodePath = '/nodes/' + encodeURIComponent(node.id);
  if (node.kind === 'image') return <ChatImage src={resource(nodePath + '/image')} alt={node.title} />;
  if (node.kind === 'link') return <>
    {content?.hasImage && <ChatImage src={resource(nodePath + '/link-image')} alt={content.title || node.title} linked={false} />}
    {content?.description && <p>{content.description}</p>}
    <a className="pinned-panel-link" href={node.url} target="_blank" rel="noopener noreferrer">
      {content?.title || node.url}<ArrowUpRight size={14} aria-hidden="true" />
    </a>
  </>;
  if (typeof content?.markdown === 'string') {
    const source = node.kind === 'chat' ? { chatId: node.id } : { markdownId: node.id };
    return <div className="message-body">
      {content.markdown ? <BoardMarkdown workspace={workspace} {...source}>{content.markdown}</BoardMarkdown>
        : <p>Пустая заметка.</p>}
    </div>;
  }
  if (node.kind === 'chat' && !node.archived && node.messages?.length) return <div className="pinned-chat-history">
    {node.messages.slice(-20).map((message, index) => <div className={`message ${message.role === 'assistant' ? 'assistant' : 'user'}`} key={index}>
      <p className="message-author">{message.role === 'assistant' ? 'Codex' : 'Ты'}</p>
      <div className="message-body">
        {message.text && <BoardMarkdown workspace={workspace} chatId={node.id} chatRole={message.role}>{message.text}</BoardMarkdown>}
        {message.images?.map(image => <ChatImage key={image.path}
          src={chatImageUrl(node.id, image.path, workspace)} alt={image.name} />)}
      </div>
    </div>)}
  </div>;
  if (node.kind === 'sticky' && node.text) return <p className="pinned-sticky-text">{node.text}</p>;
  return <p>{node.path || node.exampleDialogue?.answer || (node.kind === 'chat' ? 'Сообщений пока нет.' : node.title)}</p>;
}
