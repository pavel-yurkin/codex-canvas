import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, LocateFixed, Pin, PinOff, RefreshCw } from 'lucide-react';
import ChatImage, { chatImageUrl } from './ChatImage.jsx';
import { isPresentation } from './presentations.js';
import { isSpreadsheet } from './spreadsheets.js';
import { workspaceAPIPath, workspacePageURL } from './workspace-api.js';
import './pinned-item.css';

const storageKey = 'orbiwise-floating-pin';
const PinnedItemContext = createContext(null);
const BoardMarkdown = lazy(() => import('./BoardMarkdown.jsx'));
const PinnedDocumentPreview = lazy(() => import('./PinnedDocumentPreview.jsx'));
export const pinItemLabel = 'Закрепить поверх Orbiwise';
export const unpinItemLabel = 'Открепить панель';

function readPin() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (typeof saved?.workspaceId !== 'string' || !/^[a-z\d-]+$/i.test(saved.workspaceId)
      || typeof saved.nodeId !== 'string' || !/^[\w-]{1,128}$/.test(saved.nodeId)) return null;
    const { left, top } = saved.position ?? {};
    return { workspaceId: saved.workspaceId, nodeId: saved.nodeId,
      workspaceTitle: typeof saved.workspaceTitle === 'string' ? saved.workspaceTitle : '',
      position: Number.isFinite(left) && Number.isFinite(top) ? { left, top } : null };
  } catch { return null; }
}

export function usePinnedItem() {
  return useContext(PinnedItemContext);
}

export function PinnedItemProvider({ children, workspaces }) {
  const [pin, setPin] = useState(readPin);
  const locateSource = useRef(null);
  const current = useRef(pin);

  function updatePin(next) {
    current.current = next;
    try {
      if (next) localStorage.setItem(storageKey, JSON.stringify(next));
      else localStorage.removeItem(storageKey);
    } catch { /* Pinning still works until the page leaves this folder. */ }
    setPin(next);
  }

  const togglePin = (workspaceId, nodeId, workspaceTitle) => {
    const existing = current.current;
    updatePin(existing?.workspaceId === workspaceId && existing.nodeId === nodeId ? null
      : { workspaceId, nodeId, workspaceTitle, position: null });
  };

  return <PinnedItemContext.Provider value={{ pin, togglePin, locateSource }}>
    {children}
    {pin && <PinnedPanel key={`${pin.workspaceId}:${pin.nodeId}`} pin={pin}
      workspaceTitle={workspaces?.find(item => item.id === pin.workspaceId)?.title || pin.workspaceTitle}
      onUnpin={() => updatePin(null)} onPosition={position => updatePin({ ...current.current, position })}
      onLocate={() => {
        if (locateSource.current) locateSource.current(pin.workspaceId, pin.nodeId);
        else location.replace(workspacePageURL(pin.workspaceId, pin.nodeId));
      }} />}
  </PinnedItemContext.Provider>;
}

function clampPosition(left, top, rect) {
  return {
    left: Math.max(8, Math.min(left, window.innerWidth - rect.width - 8)),
    top: Math.max(8, Math.min(top, window.innerHeight - rect.height - 8)),
  };
}

async function loadPinnedNode(request, id, signal) {
  try { return await request('/nodes/' + id, signal); }
  catch (error) {
    // The desktop launcher can keep an earlier API process running after a frontend update.
    if (error.status !== 404 || error.message !== 'Запрос не найден.') throw error;
    const board = await request('/board', signal);
    const node = board.nodes.find(item => encodeURIComponent(item.id) === id);
    if (!node) throw new Error('Исходная карточка недоступна.');
    return node;
  }
}

function PinnedPanel({ pin, workspaceTitle, onUnpin, onPosition, onLocate }) {
  const panel = useRef(null);
  const drag = useRef(null);
  const [position, setPosition] = useState(pin.position);
  const [revision, setRevision] = useState(0);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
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
    const refresh = () => { if (!document.hidden) setRevision(current => current + 1); };
    const timer = setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const id = encodeURIComponent(pin.nodeId);
    async function load() {
      try {
        let node = await loadPinnedNode(request, id, signal);
        let content;
        if (node.kind === 'markdown' || (node.kind === 'chat' && node.archived && node.artifactPath)) {
          content = await request('/markdown/' + id, signal);
        } else if (node.kind === 'link') {
          content = await request(`/nodes/${id}/link-preview`, signal).catch(() => null);
        } else if (node.kind === 'chat' && node.deferredHistory) {
          node = await request(`/chat/${id}/history`, signal, 'POST');
        }
        if (!signal.aborted) { setPreview({ node, content }); setError(''); }
      } catch (failure) {
        if (!signal.aborted) setError(failure.message);
      }
    }
    load();
    return () => controller.abort();
  }, [pin.nodeId, request, revision]);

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

  const title = preview?.node.title || 'Закреплённая карточка';
  return <section ref={panel} className="pinned-panel" aria-label="Закреплённая карточка" style={position || undefined}>
    <header className="pinned-panel-header">
      <div className="pinned-panel-grip" tabIndex={-1} onPointerDown={startDrag} onPointerMove={moveDrag}
        onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}>
        <Pin size={16} aria-hidden="true" />
        <div className="pinned-panel-heading"><strong title={title}>{title}</strong>
          {workspaceTitle && <small title={workspaceTitle}>{workspaceTitle}</small>}</div>
      </div>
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
