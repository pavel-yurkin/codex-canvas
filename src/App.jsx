import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Background, MarkerType, ReactFlow, ReactFlowProvider, useNodesInitialized, useReactFlow, useStoreApi, useViewport } from '@xyflow/react';
import { ArrowDownToLine, ArrowUpRight, Check, FileText, Folder, FolderOpen, Frame,
  Image, Link2, Maximize, MessageSquare, Minus, MousePointer2, Network, PanelLeft, Plus, StickyNote, X } from 'lucide-react';
import { api, absolutePosition, byDepth, canvasFileKind, dimensions, frameAt, frameTargets,
  importCanvasFile, placeInFrame, streamChat } from './board.js';
import { ChatDraftsContext, nodeTypes } from './CanvasNodes.jsx';
import CanvasContextMenu, { hasCanvasDestination, isContextMenuKey } from './CanvasContextMenu.jsx';
import Inspector from './Inspector.jsx';
import GraphView, { GRAPH_FIT_OPTIONS } from './GraphView.jsx';
import MarkdownEditor from './MarkdownEditor.jsx';
import WorkspaceSwitcher from './WorkspaceSwitcher.jsx';
import WorkspaceView from './WorkspaceView.jsx';
import { createNoteLinkIndex } from './note-links.js';
import { chatPresets } from './chat-presets.js';
import { workspaceAPIPath, workspaceId, workspacePageURL } from './workspace-api.js';
import { saveWorkspaceSession } from './workspace-session.js';
import { CANVAS_TAB_ID, initialWorkspace, updateWorkspace } from './workspace-tabs.js';

const tools = [
  { id: 'select', label: 'Курсор', key: '1', Icon: MousePointer2 },
  ...chatPresets.map(({ id, label, key }) => ({ id, label, key, chatPreset: id, Icon: MessageSquare })),
  { id: 'sticky', label: 'Стикер', key: '5', Icon: StickyNote },
  { id: 'frame', label: 'Рамка', Icon: Frame },
  { id: 'chat', label: 'Чат', Icon: MessageSquare },
  { id: 'markdown', label: 'Markdown', Icon: FileText },
  { id: 'link', label: 'Связь', Icon: Link2 },
  { id: 'graph', label: 'Граф', Icon: Network },
];

const toolHints = {
  frame: 'Нажми на канвас или внутрь рамки',
  chat: 'Нажми на канвас или внутрь нужной рамки',
  sticky: 'Нажми, чтобы поставить стикер',
  link: 'Выбери первую карточку',
};

const placementModes = new Set(['frame', 'chat', 'sticky']);
const mediaKinds = new Set(['sticky', 'markdown', 'image']);
const icons = { frame: Folder, chat: MessageSquare, sticky: StickyNote, markdown: FileText, image: Image };
const workspaceSuffix = workspaceId === 'default' ? '' : ':' + workspaceId;
const draftStorageKey = 'codex-canvas-chat-drafts' + workspaceSuffix;
const optionsStorageKey = 'codex-canvas-run-options' + workspaceSuffix;
const nativeContextTargets = 'a, input, textarea, select, [contenteditable="true"]';

function canEditMarkdown(node) {
  return node?.kind === 'markdown' || Boolean(node?.archived && node.artifactPath);
}

function mergeNoteDocuments(nodes, documents) {
  const boardIds = new Set(nodes.map(node => node.id));
  const boardNotes = nodes.filter(canEditMarkdown).map(node => ({
    id: node.id, kind: node.kind, title: node.title, parentId: node.parentId,
    path: node.artifactPath ?? node.path, artifactPath: node.artifactPath, archived: node.archived,
  }));
  return [...boardNotes, ...documents.filter(document => !boardIds.has(document.id))];
}

function graphWithNotes(nodes, manualEdges, documents, noteEdges) {
  const graphNodes = [...nodes];
  const ids = new Set(nodes.map(node => node.id));
  const folders = new Map(nodes.filter(node => node.kind === 'frame' && node.path)
    .map(node => [node.path.normalize('NFC'), node.id]));
  for (const document of documents) {
    if (ids.has(document.id)) continue;
    let path = '';
    let parentId = null;
    for (const folder of document.path.normalize('NFC').split('/').slice(0, -1)) {
      path = path ? path + '/' + folder : folder;
      if (!folders.has(path)) {
        const id = 'note-folder:' + path;
        folders.set(path, id);
        graphNodes.push({ id, title: folder, kind: 'frame', parentId, path });
      }
      parentId = folders.get(path);
    }
    ids.add(document.id);
    graphNodes.push({ ...document, parentId });
  }
  const edgeKey = ({ source, target }) => JSON.stringify([source, target].sort());
  const connected = new Set(manualEdges.map(edgeKey));
  const edges = [...manualEdges];
  for (const edge of noteEdges) {
    const key = edgeKey(edge);
    if (!ids.has(edge.source) || !ids.has(edge.target) || connected.has(key)) continue;
    connected.add(key);
    edges.push(edge);
  }
  return { nodes: graphNodes, edges };
}

function readChatState(key) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

async function workspaceCatalog(title) {
  const response = await fetch('/api/workspaces', title === undefined ? undefined : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || 'Не удалось открыть список канвасов.');
  return result;
}

const edgeOptions = {
  type: 'smoothstep',
  zIndex: 12,
  style: { stroke: 'var(--canvas-edge)', strokeWidth: 1.8 },
  markerEnd: { type: MarkerType.ArrowClosed, width: 15, height: 15, color: '#69ba82' },
};

function withDraftGeometry(node, draft) {
  if (!draft) return node;
  return {
    ...node,
    parentId: draft.parentId,
    position: draft.position ?? node.position,
    dragging: draft.dragging ?? false,
    style: draft.size ? { ...node.style, ...draft.size } : node.style,
  };
}

function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true">
        <svg width="23" height="23" viewBox="0 0 24 24" fill="none">
          <rect x="3" y="3" width="13" height="13" rx="3" stroke="currentColor" strokeWidth="1.7" />
          <path d="M8 16v2a3 3 0 0 0 3 3h7a3 3 0 0 0 3-3v-7a3 3 0 0 0-3-3h-2" stroke="currentColor" strokeWidth="1.7" />
          <circle cx="9.5" cy="9.5" r="1.5" fill="currentColor" />
        </svg>
      </span>
      <span>Codex <strong>Canvas</strong></span>
    </div>
  );
}

function ZoomControls({ graph }) {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const { zoom } = useViewport();
  const fitLabel = graph ? 'Показать весь граф' : 'Показать всю доску';
  return (
    <div className="zoom-controls" aria-label="Масштаб">
      <button type="button" className="icon-btn" title="Уменьшить" aria-label="Уменьшить" onClick={() => zoomOut({ duration: 180 })}><Minus size={16} /></button>
      <span>{Math.round(zoom * 100)}%</span>
      <button type="button" className="icon-btn" title="Увеличить" aria-label="Увеличить" onClick={() => zoomIn({ duration: 180 })}><Plus size={16} /></button>
      <i />
      <button type="button" className="icon-btn" title={fitLabel} aria-label={fitLabel}
        onClick={() => fitView(graph ? { ...GRAPH_FIT_OPTIONS, duration: 260 } : { duration: 260, padding: 0.18, maxZoom: 1 })}><Maximize size={15} /></button>
    </div>
  );
}

function NameDialog({ dialog, pending, submit, close }) {
  const inputRef = useRef(null);
  const title = dialog.kind === 'frame' ? 'Новая рамка' : 'Новый чат';
  const Icon = icons[dialog.kind];
  const preset = chatPresets.find(item => item.id === dialog.chatPreset);
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);
  return (
    <div className="modal-backdrop" onMouseDown={event => {
      if (event.target === event.currentTarget && !pending) close();
    }}>
      <form className="name-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title"
        onSubmit={event => { event.preventDefault(); submit(inputRef.current.value); }}>
        <div className="dialog-head">
          <span className="dialog-icon"><Icon size={20} /></span>
          <button type="button" title="Закрыть" aria-label="Закрыть окно" className="icon-btn" onClick={close} disabled={pending}><X size={18} /></button>
        </div>
        <h2 id="dialog-title">{dialog.node ? 'Переименовать' : preset ? title + ' · ' + preset.label : title}</h2>
        <p><FolderOpen size={15} />{dialog.parent?.path || 'Корень доски'}</p>
        <label htmlFor="item-name">Название</label>
        <input id="item-name" ref={inputRef} required maxLength={100}
          defaultValue={dialog.node?.title || ''} placeholder={dialog.kind === 'frame' ? 'Например, Дизайн' : 'Например, Главная страница'} />
        {dialog.error && <div className="dialog-error" role="alert">{dialog.error}</div>}
        <div className="dialog-actions">
          <button type="button" className="button outline" onClick={close} disabled={pending}>Отмена</button>
          <button type="submit" className="button primary" disabled={pending}>{pending ? 'Сохранение…' : dialog.node ? 'Сохранить' : 'Создать'}</button>
        </div>
      </form>
    </div>
  );
}

export default function App({ savedWorkspace }) {
  const flow = useReactFlow();
  const flowStore = useStoreApi();
  const nodesMeasured = useNodesInitialized();
  const [board, setBoard] = useState({ nodes: [], edges: [], root: '' });
  const [ready, setReady] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [largeChatId, setLargeChatId] = useState(null);
  const [edgeId, setEdgeId] = useState(null);
  const [toolId, setToolId] = useState('select');
  const activeTool = tools.find(tool => tool.id === toolId);
  const mode = activeTool.chatPreset ? 'chat' : toolId;
  const [workspace, dispatchWorkspace] = useReducer(updateWorkspace, savedWorkspace?.tabs ?? initialWorkspace);
  const [workspaces, setWorkspaces] = useState([]);
  const [workspaceListError, setWorkspaceListError] = useState('');
  const [catalogReady, setCatalogReady] = useState(false);
  const [switchingCanvas, setSwitchingCanvas] = useState(false);
  const switchingCanvasRef = useRef(false);
  const workspaceSwitchRef = useRef(null);
  const [markdownRevisions, setMarkdownRevisions] = useState({});
  const [linkedNotes, setLinkedNotes] = useState({ documents: [], edges: [], status: 'loading' });
  const linkRequest = useRef(0);
  const [linkStart, setLinkStart] = useState(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [navigatorOpen, setNavigatorOpen] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [contextMenu, setContextMenu] = useState(null);
  const closeContextMenu = useCallback(() => setContextMenu(null), []);
  const [savingDialog, setSavingDialog] = useState(false);
  const [chatDrafts, setChatDrafts] = useState(() => savedWorkspace?.chatDrafts ?? readChatState(draftStorageKey));
  const [chatFiles, setChatFiles] = useState(() => savedWorkspace?.chatFiles ?? {});
  const [runOptions, setRunOptions] = useState(() => savedWorkspace?.runOptions ?? readChatState(optionsStorageKey));
  // Keep input updates independent of React Flow’s node store.
  const changeChatDraft = useCallback((id, value) => {
    setChatDrafts(current => {
      const next = { ...current };
      if (value) next[id] = value;
      else delete next[id];
      return next;
    });
  }, []);
  const changeChatFiles = useCallback((id, files) => {
    setChatFiles(current => ({ ...current, [id]: files }));
  }, []);
  const changeRunOptions = useCallback((id, options) => {
    setRunOptions(current => ({ ...current, [id]: options }));
  }, []);
  const draftContext = useMemo(() => ({
    drafts: chatDrafts,
    changeDraft: changeChatDraft,
    files: chatFiles,
    changeFiles: changeChatFiles,
    options: runOptions,
    changeOptions: changeRunOptions,
  }), [chatDrafts, chatFiles, runOptions, changeChatDraft, changeChatFiles, changeRunOptions]);
  const [canvasSize, setCanvasSize] = useState({ width: 900, height: 640 });
  const [targetId, setTargetId] = useState(null);
  const [running, setRunning] = useState({});
  const [chatActivity, setChatActivity] = useState({});
  const [toast, setToast] = useState(null);
  const [seeding, setSeeding] = useState(false);
  const [newSticker, setNewSticker] = useState(null);
  const rankedNodes = useMemo(() => byDepth(board.nodes), [board.nodes]);
  const targets = useMemo(() => frameTargets(rankedNodes), [rankedNodes]);
  const childCounts = useMemo(() => {
    const counts = new Map();
    for (const { parentId } of board.nodes) {
      if (parentId) counts.set(parentId, (counts.get(parentId) ?? 0) + 1);
    }
    return counts;
  }, [board.nodes]);
  const selected = board.nodes.find(node => node.id === selectedId);
  const showGraph = mode === 'graph';
  const workspaceTitle = workspaces.find(item => item.id === workspaceId)?.title
    ?? (workspaceId === 'default' ? 'Рабочая доска' : 'Канвас');
  const boardTitle = showGraph ? 'Граф связей' : workspaceTitle;
  const inspectorNode = showGraph || navigatorOpen ? null : selected;
  const inspectorVisible = navigatorOpen || Boolean(inspectorNode && (inspectorNode.kind === 'frame' || detailsOpen));
  const linkDocuments = useMemo(() => mergeNoteDocuments(board.nodes, linkedNotes.documents), [board.nodes, linkedNotes.documents]);
  const noteIndex = useMemo(() => createNoteLinkIndex(linkDocuments), [linkDocuments]);
  const linkDocumentsById = useMemo(() => new Map(linkDocuments.map(note => [note.id, note])), [linkDocuments]);
  const backlinksById = useMemo(() => {
    const incoming = new Map();
    for (const { source, target } of linkedNotes.edges) {
      const document = linkDocumentsById.get(source);
      if (!document || !linkDocumentsById.has(target)) continue;
      if (!incoming.has(target)) incoming.set(target, []);
      incoming.get(target).push(document);
    }
    for (const sources of incoming.values()) {
      sources.sort((left, right) => left.title.localeCompare(right.title, 'ru') || left.path.localeCompare(right.path, 'ru'));
    }
    return incoming;
  }, [linkedNotes.edges, linkDocumentsById]);
  const nodesById = useMemo(() => new Map(
    [...linkDocuments, ...board.nodes].map(node => [node.id, node]),
  ), [linkDocuments, board.nodes]);
  const noteGraph = useMemo(() => showGraph
    ? graphWithNotes(board.nodes, board.edges, linkDocuments, linkedNotes.edges) : null,
  [showGraph, board.nodes, board.edges, linkDocuments, linkedNotes.edges]);
  const noteLocations = JSON.stringify(board.nodes.filter(node => node.kind === 'frame' || canEditMarkdown(node))
    .map(node => [node.id, node.title, node.path, node.artifactPath, node.parentId]));
  const activeTabs = workspace.panes.map(pane => pane.activeId);
  const focusedTab = workspace.panes.find(pane => pane.id === workspace.focusedPane)?.activeId;
  const canvasVisible = activeTabs.includes(CANVAS_TAB_ID);
  const canvasFocused = focusedTab === CANVAS_TAB_ID;
  const markdownDocuments = workspace.panes.flatMap(pane => pane.tabs.map(id => nodesById.get(id)).filter(Boolean));
  const activeMarkdownIds = activeTabs.filter(id => id && id !== CANVAS_TAB_ID);
  const activeMarkdownKey = activeMarkdownIds.join(',');
  const inlineId = selected?.kind === 'chat' && !canEditMarkdown(selected) && mode === 'select' ? selected.id : null;
  const compactCanvas = canvasSize.width < 450;
  const largeEditor = Boolean(inlineId && largeChatId === inlineId);
  const editorWidth = Math.min(largeEditor ? 720 : 430, Math.max(285, canvasSize.width - 36));
  const editorHeight = Math.min(largeEditor ? 660 : 418, Math.max(295, canvasSize.height - 100));
  const toastTimer = useRef(null);
  const initialFit = useRef(false);
  const canvas = useRef(null);
  const canvasFoot = useRef(null);
  const canvasPointer = useRef(null);
  const markdownPicker = useRef(null);
  const markdownPosition = useRef(null);
  const activeRequests = useRef(new Set());
  const edgeWrite = useRef(Promise.resolve());
  const nodeWrites = useRef(new Map());
  const layoutDrafts = useRef(new Map());
  const dirtyLayouts = useRef(new Set());
  const layoutFrame = useRef(null);
  const dragItem = useRef(null);
  const targetRef = useRef(null);
  const targetsRef = useRef(targets);
  targetsRef.current = targets;
  const boardRef = useRef(board);
  boardRef.current = board;
  const contextNodes = contextMenu?.ids.map(id => board.nodes.find(node => node.id === id)).filter(hasCanvasDestination);

  function notify(message, error = false) {
    clearTimeout(toastTimer.current);
    setToast({ message, error });
    toastTimer.current = setTimeout(() => setToast(null), error ? 8500 : 3600);
  }

  const loadWorkspaces = useCallback(async () => {
    setWorkspaceListError('');
    try {
      const { workspaces } = await workspaceCatalog();
      setWorkspaces(workspaces);
      setCatalogReady(true);
    } catch (error) {
      setWorkspaceListError(error.message);
    }
  }, []);

  useEffect(() => { loadWorkspaces(); }, [loadWorkspaces]);

  async function switchCanvas(chooseWorkspace) {
    if (switchingCanvasRef.current) return;
    if (activeRequests.current.size) throw new Error('Дождись завершения работы Codex, прежде чем менять канвас.');
    if (workspaceSwitchRef.current.isSaving()) throw new Error('Дождись сохранения заметки.');
    switchingCanvasRef.current = true;
    setSwitchingCanvas(true);
    try {
      await Promise.all([...nodeWrites.current.values(), edgeWrite.current]);
      const targetId = await chooseWorkspace();
      const markdown = workspaceSwitchRef.current.drafts();
      try {
        await saveWorkspaceSession(workspaceId, { tabs: workspace, markdown, chatDrafts, chatFiles, runOptions });
      } catch {
        if (markdown.length || Object.keys(chatDrafts).length || Object.values(chatFiles).some(files => files.length)) {
          throw new Error('Не удалось сохранить черновики для переключения. Сохрани изменения и попробуй снова.');
        }
      }
      workspaceSwitchRef.current.allowNavigation();
      window.location.replace(workspacePageURL(targetId));
    } catch (error) {
      setSwitchingCanvas(false);
      switchingCanvasRef.current = false;
      throw error;
    }
  }

  function selectCanvas(id) {
    if (id !== workspaceId) switchCanvas(() => id).catch(error => notify(error.message, true));
  }

  function createCanvas(title) {
    return switchCanvas(async () => {
      const { workspace } = await workspaceCatalog(title);
      setWorkspaces(current => [...current, workspace]);
      return workspace.id;
    });
  }

  const refreshNoteLinks = useCallback(async () => {
    const request = ++linkRequest.current;
    try {
      const result = await api('/markdown/links');
      if (request === linkRequest.current) setLinkedNotes({ ...result, status: 'ready' });
      return result;
    } catch {
      if (request === linkRequest.current) setLinkedNotes(current => ({ ...current, status: 'error' }));
      return null;
    }
  }, []);

  useEffect(() => {
    if (ready) refreshNoteLinks();
  }, [ready, noteLocations, showGraph, activeMarkdownKey, refreshNoteLinks]);

  useEffect(() => {
    if (!ready) return;
    const refresh = () => refreshNoteLinks();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [ready, refreshNoteLinks]);

  useEffect(() => {
    api('/board')
      .then(result => {
        initialFit.current = result.nodes.length > 0;
        setBoard(result);
        setReady(true);
      })
      .catch(error => notify(error.message, true));
    return () => {
      clearTimeout(toastTimer.current);
      if (layoutFrame.current !== null) cancelAnimationFrame(layoutFrame.current);
    };
  }, []);

  useEffect(() => {
    if (!ready || !nodesMeasured || !flow.viewportInitialized || !initialFit.current) return;
    initialFit.current = false;
    flow.fitView({ padding: 0.19, maxZoom: 1 });
  }, [ready, nodesMeasured, flow.viewportInitialized, flow.fitView]);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setCanvasSize({ width, height });
    });
    observer.observe(canvas.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!inlineId || !canvasVisible) return;
    const frame = requestAnimationFrame(() => {
      const nodes = boardRef.current.nodes;
      const chat = nodes.find(node => node.id === inlineId);
      if (!chat) return;
      const origin = absolutePosition(chat, nodes);
      const current = flow.getViewport();
      const left = 18;
      const top = 50;
      const right = 18;
      const bottom = (canvasFoot.current?.offsetHeight ?? 36) + 24;
      const zoom = Math.max(0.25, Math.min(
        1.15, Math.max(0.9, current.zoom),
        (canvasSize.width - left - right) / editorWidth,
        (canvasSize.height - top - bottom) / editorHeight,
      ));
      const x = Math.min(
        canvasSize.width - right - (origin.x + editorWidth) * zoom,
        Math.max(left - origin.x * zoom, current.x + origin.x * (current.zoom - zoom)),
      );
      const y = Math.min(
        canvasSize.height - bottom - (origin.y + editorHeight) * zoom,
        Math.max(top - origin.y * zoom, current.y + origin.y * (current.zoom - zoom)),
      );
      if (Math.abs(x - current.x) > 1 || Math.abs(y - current.y) > 1 || Math.abs(zoom - current.zoom) > 0.01) {
        flow.setViewport({ x, y, zoom }, { duration: 180 });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [inlineId, canvasVisible, compactCanvas, canvasSize, editorWidth, editorHeight, flow.getViewport, flow.setViewport]);

  useEffect(() => {
    try {
      sessionStorage.setItem(draftStorageKey, JSON.stringify(chatDrafts));
      sessionStorage.setItem(optionsStorageKey, JSON.stringify(runOptions));
    } catch {
      // Drafts stay in memory if this browser disables session storage.
    }
  }, [chatDrafts, runOptions]);

  useEffect(() => {
    function isCanvasPasteTarget(target) {
      return ready && !dialog && !switchingCanvasRef.current && canvasFocused
        && !target?.closest?.('input,textarea,select,[contenteditable="true"]');
    }

    function pasteToCanvas(event) {
      if (event.defaultPrevented || !isCanvasPasteTarget(event.target)) return;
      const clipboard = event.clipboardData;
      const files = Array.from(clipboard?.files || []);
      if (!files.length) {
        for (const item of clipboard?.items || []) {
          if (item.kind !== 'file') continue;
          const file = item.getAsFile();
          if (file) files.push(file);
        }
      }
      const supported = files.filter(canvasFileKind);
      if (!supported.length) return;
      event.preventDefault();
      addFiles(supported, canvasInsertionPoint());
    }

    function pasteNativeImage(event) {
      const file = event.detail;
      if (isCanvasPasteTarget(document.activeElement) && file instanceof File && canvasFileKind(file) === 'image') {
        addFiles([file], canvasInsertionPoint());
      }
    }

    window.addEventListener('paste', pasteToCanvas);
    window.addEventListener('canvas-image-paste', pasteNativeImage);
    return () => {
      window.removeEventListener('paste', pasteToCanvas);
      window.removeEventListener('canvas-image-paste', pasteNativeImage);
    };
  }, [ready, dialog, canvasFocused, flow.screenToFlowPosition]);

  useEffect(() => {
    function shortcuts(event) {
      if (event.defaultPrevented || switchingCanvasRef.current) return;
      if (!canvasFocused && !dialog) {
        if (event.key === 'Escape' && !event.target.closest?.('dialog[open]')) {
          dispatchWorkspace({ type: 'select', tabId: CANVAS_TAB_ID });
        }
        return;
      }
      if (event.key === 'Escape') {
        if (dialog && !savingDialog) setDialog(null);
        else if (navigatorOpen) setNavigatorOpen(false);
        else if (showGraph) changeMode('select');
        else if (detailsOpen) setDetailsOpen(false);
        else if (inlineId) setSelectedId(null);
        else changeMode('select');
        return;
      }
      if (dialog || event.isComposing || event.target.closest?.('input, textarea, select, [contenteditable], [role="dialog"]')
        || event.metaKey || event.ctrlKey || event.altKey) return;
      const tool = tools.find(item => item.key === event.key);
      if (tool && ready && !seeding && !event.repeat && !event.shiftKey) {
        event.preventDefault();
        changeMode(tool.id);
      }
      if (edgeId && ['Backspace', 'Delete'].includes(event.key)) {
        event.preventDefault();
        saveEdges(boardRef.current.edges.filter(edge => edge.id !== edgeId));
        setEdgeId(null);
      }
    }
    window.addEventListener('keydown', shortcuts);
    return () => window.removeEventListener('keydown', shortcuts);
  }, [dialog, savingDialog, edgeId, ready, seeding, inlineId, detailsOpen, navigatorOpen, showGraph, canvasFocused]);

  function changeMode(next) {
    setToolId(next);
    setNavigatorOpen(false);
    setLinkStart(null);
    dragItem.current = null;
    highlightFrame(null);
    if (next === 'graph') {
      setEdgeId(null);
      setDetailsOpen(false);
    }
  }

  function mergeNode(node) {
    setBoard(current => {
      const exists = current.nodes.some(item => item.id === node.id);
      return {
        ...current,
        nodes: exists ? current.nodes.map(item => item.id === node.id ? node : item) : [...current.nodes, node],
      };
    });
  }

  function open(id, focus = false) {
    setSelectedId(id);
    setNavigatorOpen(false);
    setEdgeId(null);
    setDetailsOpen(false);
    if (focus) {
      const item = boardRef.current.nodes.find(node => node.id === id);
      if (item?.kind === 'frame') flow.fitView({ nodes: [{ id }], duration: 230, padding: 0.32, maxZoom: 1 });
    }
  }

  function openFromGraph(id) {
    const node = nodesById.get(id);
    if (canEditMarkdown(node)) {
      openMarkdown(id);
      return;
    }
    changeMode('select');
    open(id);
    if (node && node.kind !== 'chat') {
      requestAnimationFrame(() => flow.fitView({ nodes: [{ id }], duration: 230, padding: 0.32, maxZoom: 1 }));
    }
  }

  function openMarkdown(id, knownDocument = nodesById.get(id)) {
    if (!canEditMarkdown(knownDocument)) return;
    setNavigatorOpen(false);
    closeContextMenu();
    dispatchWorkspace({ type: 'open', tabId: id });
  }

  async function openNote(sourceId, reference) {
    const sourcePath = linkDocumentsById.get(sourceId)?.path;
    let target = noteIndex.resolve(reference, sourcePath);
    if (!target) {
      const fresh = await refreshNoteLinks();
      if (fresh) {
        const documents = mergeNoteDocuments(boardRef.current.nodes, fresh.documents);
        target = createNoteLinkIndex(documents).resolve(reference, documents.find(note => note.id === sourceId)?.path);
      }
    }
    if (target) openMarkdown(target.id, target);
    else notify(`Файл «${reference}» не найден. Проверь имя или укажи путь внутри папки доски.`, true);
  }

  const noteLinks = {
    suggest: (id, query) => noteIndex.suggest(linkDocumentsById.get(id)?.path ?? '', query),
    open: openNote,
  };

  function onMarkdownSaved(id) {
    setMarkdownRevisions(current => ({ ...current, [id]: (current[id] ?? 0) + 1 }));
    refreshNoteLinks();
  }

  function closeChat() {
    setDetailsOpen(false);
    setNavigatorOpen(false);
    setSelectedId(null);
  }

  function makeDialog(kind, parent, point, chatPreset) {
    const pos = insertionPosition(kind, parent, point);
    setDialog({ kind, parent, pos, chatPreset });
    changeMode('select');
  }

  function insertionPosition(kind, parent, point) {
    const nodes = boardRef.current.nodes;
    if (!point) return parent ? placeInFrame(kind, parent, nodes) : { x: 120, y: 120 };
    const origin = parent ? absolutePosition(parent, nodes) : { x: 0, y: 0 };
    const size = dimensions(kind, parent);
    const x = point.x - origin.x - 12;
    const y = point.y - origin.y - 20;
    return parent
      ? { x: Math.max(12, Math.min(x, parent.width - size.width - 12)), y: Math.max(48, Math.min(y, parent.height - size.height - 12)) }
      : { x, y };
  }

  function canvasInsertionPoint() {
    const { left, top, width, height } = canvas.current.getBoundingClientRect();
    return flow.screenToFlowPosition(canvasPointer.current || { x: left + width / 2, y: top + height / 2 });
  }

  async function addFiles(files, point) {
    const parent = frameAt(point, targetsRef.current);
    changeMode('select');
    closeContextMenu();
    for (const [index, file] of files.entries()) {
      const kind = canvasFileKind(file);
      if (!kind) continue;
      const offset = index * 24;
      const bounds = {
        ...insertionPosition(kind, parent, { x: point.x + offset, y: point.y + offset }),
        ...dimensions(kind, parent),
      };
      try {
        const node = await importCanvasFile(file, kind, { ...bounds, parentId: parent?.id ?? null });
        mergeNode(node);
        open(node.id);
        if (parent) await fitInside(parent.id, bounds);
      } catch (error) {
        notify(error.message, true);
      }
    }
  }

  function openMarkdownPicker() {
    markdownPosition.current = canvasInsertionPoint();
    markdownPicker.current?.click();
  }

  async function addSticker(parent, point) {
    changeMode('select');
    const bounds = { ...insertionPosition('sticky', parent, point), ...dimensions('sticky', parent) };
    try {
      const node = await api('/nodes', 'POST', { kind: 'sticky', title: 'Стикер', parentId: parent?.id ?? null, ...bounds });
      mergeNode(node);
      setNewSticker(node.id);
      open(node.id);
      if (parent) await fitInside(parent.id, bounds);
    } catch (error) {
      notify(error.message, true);
    }
  }

  function queueNodeWrite(id, apply) {
    const previous = nodeWrites.current.get(id) ?? Promise.resolve();
    const write = previous.then(apply);
    const settled = write.catch(() => undefined);
    nodeWrites.current.set(id, settled);
    settled.then(() => {
      if (nodeWrites.current.get(id) === settled) nodeWrites.current.delete(id);
    });
    return write;
  }

  function saveStickyField(id, field, value) {
    return queueNodeWrite(id, async () => {
      const updated = await api('/nodes/' + id, 'PATCH', { [field]: value });
      const change = field === 'title' ? { title: updated.title, path: updated.path } : { [field]: updated[field] };
      setBoard(current => ({
        ...current,
        nodes: current.nodes.map(node => node.id === id ? { ...node, ...change } : node),
      }));
      return updated;
    });
  }

  async function saveStickyContent(id, field, value) {
    try {
      return await saveStickyField(id, field, value);
    } catch (error) {
      notify(error.message, true);
      throw error;
    }
  }

  async function fitInside(parentId, bounds) {
    let parent = boardRef.current.nodes.find(node => node.id === parentId);
    let child = bounds;
    while (parent) {
      const width = Math.max(parent.width, child.x + child.width + 14);
      const height = Math.max(parent.height, child.y + child.height + 14);
      if (width === parent.width && height === parent.height) break;
      const updated = await api('/nodes/' + parent.id, 'PATCH', { width, height });
      mergeNode(updated);
      child = updated;
      parent = boardRef.current.nodes.find(node => node.id === child.parentId);
    }
  }

  async function submitTitle(input) {
    const title = input.trim();
    if (!title || !dialog || savingDialog) return;
    setSavingDialog(true);
    try {
      const { node, kind, parent, pos, chatPreset } = dialog;
      let item;
      if (node?.kind === 'sticky') {
        item = await saveStickyField(node.id, 'title', title);
      } else if (node) {
        item = await api('/nodes/' + node.id, 'PATCH', { title });
      } else {
        const bounds = { ...pos, ...dimensions(kind, parent) };
        if (parent) await fitInside(parent.id, bounds);
        item = await api('/nodes', 'POST', { kind, title, parentId: parent?.id ?? null, chatPreset, ...bounds });
      }
      if (node?.kind !== 'sticky') mergeNode(item);
      setDialog(null);
      open(item.id);
      if (node?.kind === 'frame') {
        const updated = await api('/board');
        setBoard(updated);
      }
      if (!node) notify(kind === 'frame' ? 'Папка создана' : 'Чат создан');
    } catch (error) {
      setDialog(current => current && { ...current, error: error.message });
    } finally {
      setSavingDialog(false);
    }
  }

  function placeAt(event, kind, chatPreset) {
    const point = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const parent = frameAt(point, targets);
    if (kind === 'sticky') addSticker(parent, point);
    else makeDialog(kind, parent, point, chatPreset);
  }

  function saveEdges(edges) {
    setBoard(current => ({ ...current, edges }));
    edgeWrite.current = edgeWrite.current
      .catch(() => {})
      .then(() => api('/edges', 'PUT', { edges }))
      .catch(async error => {
        notify(error.message, true);
        const saved = await api('/board').catch(() => null);
        if (saved) setBoard(current => ({ ...current, edges: saved.edges }));
      });
  }

  function connect(connection) {
    const { source, target } = connection;
    const saved = boardRef.current.edges;
    if (!source || !target || source === target || saved.some(edge => edge.source === source && edge.target === target)) return;
    saveEdges([...saved, {
      id: crypto.randomUUID(), source, target,
      sourceHandle: connection.sourceHandle || 'out', targetHandle: connection.targetHandle || 'in',
    }]);
  }

  function clickNode(event, item) {
    const node = board.nodes.find(entry => entry.id === item.id);
    if (placementModes.has(mode)) placeAt(event, mode, activeTool.chatPreset);
    else if (mode === 'link') {
      if (node.kind === 'frame') return;
      if (!linkStart) setLinkStart(node.id);
      else if (linkStart !== node.id) {
        connect({ source: linkStart, target: node.id });
        changeMode('select');
      }
    } else open(node.id);
  }

  function openContextMenu(event, ids, anchor = event.currentTarget) {
    if (event.target.closest(nativeContextTargets)
      || !ids.some(id => hasCanvasDestination(boardRef.current.nodes.find(node => node.id === id)))) return;
    event.preventDefault();
    event.stopPropagation();
    const bounds = anchor.getBoundingClientRect();
    const usePointer = Boolean(event.clientX || event.clientY);
    setContextMenu({
      ids,
      anchor,
      x: usePointer ? event.clientX : bounds.left + Math.min(bounds.width / 2, 24),
      y: usePointer ? event.clientY : bounds.top + Math.min(bounds.height / 2, 24),
    });
  }

  function canvasContextKey(event) {
    if (!isContextMenuKey(event)) return;
    const anchor = event.target.closest('.react-flow__node[data-id], .react-flow__edge[data-id]');
    if (!anchor) return;
    const { id } = anchor.dataset;
    const edge = boardRef.current.edges.find(item => item.id === id);
    openContextMenu(event, edge ? [...new Set([edge.source, edge.target])] : [id], anchor);
  }

  function highlightFrame(id) {
    if (targetRef.current !== id) {
      targetRef.current = id;
      setTargetId(id);
    }
  }

  function scheduleLayoutFrame() {
    if (layoutFrame.current !== null) return;
    layoutFrame.current = requestAnimationFrame(() => {
      layoutFrame.current = null;
      const { nodes, nodeLookup, setNodes } = flowStore.getState();
      const changed = dirtyLayouts.current;
      if (changed.size) {
        const next = nodes.map(node => {
          const draft = changed.has(node.id) && layoutDrafts.current.get(node.id);
          return draft ? withDraftGeometry({ ...node, measured: nodeLookup.get(node.id)?.measured }, draft) : node;
        });
        changed.clear();
        setNodes(next);
      }
      if (dragItem.current) {
        const { frame } = dropTarget(dragItem.current);
        highlightFrame(frame?.id ?? null);
        dragItem.current = null;
      }
    });
  }

  function drawLayout(id, change) {
    const node = flowStore.getState().nodeLookup.get(id);
    layoutDrafts.current.set(id, { ...layoutDrafts.current.get(id), parentId: node?.parentId, ...change });
    dirtyLayouts.current.add(id);
    scheduleLayoutFrame();
  }

  function resize(id, rect) {
    drawLayout(id, { position: { x: rect.x, y: rect.y }, size: { width: rect.width, height: rect.height } });
  }

  function resizeEnd(id, rect) {
    resize(id, rect);
    saveLayout(id, { x: rect.x, y: rect.y, width: rect.width, height: rect.height });
  }

  function saveLayout(id, patch) {
    const draft = layoutDrafts.current.get(id);
    queueNodeWrite(id, async lastSaved => {
      let savedNode = lastSaved ?? boardRef.current.nodes.find(item => item.id === id);
      try {
        if (!savedNode) return;
        const changes = Object.fromEntries(Object.entries(patch).filter(([key, value]) => value !== savedNode[key]));
        if (!Object.keys(changes).length) return savedNode;
        const updated = await api('/nodes/' + id, 'PATCH', changes);
        savedNode = updated;
        mergeNode(updated);
        if (updated.parentId && 'parentId' in changes) await fitInside(updated.parentId, updated);
        if ('parentId' in changes && updated.kind === 'frame') {
          const saved = await api('/board');
          setBoard(saved);
        }
      } catch (error) {
        notify(error.message, true);
      } finally {
        if (layoutDrafts.current.get(id) === draft) {
          layoutDrafts.current.delete(id);
          setBoard(current => ({ ...current }));
        }
      }
      return savedNode;
    });
  }

  function dropTarget(item) {
    const node = boardRef.current.nodes.find(entry => entry.id === item.id);
    if (!node) return {};
    const parent = item.parentId && flow.getInternalNode(item.parentId)?.internals.positionAbsolute;
    const origin = { x: (parent?.x ?? 0) + item.position.x, y: (parent?.y ?? 0) + item.position.y };
    const point = { x: origin.x + node.width / 2, y: origin.y + Math.min(node.height / 2, 45) };
    return { origin, frame: frameAt(point, targetsRef.current, item.id) };
  }

  function dragStop(_, item) {
    dragItem.current = null;
    highlightFrame(null);
    if (!item) return;
    const { origin, frame } = dropTarget(item);
    if (!origin) return;
    const parentId = frame?.id ?? null;
    const frameOrigin = frame && flow.getInternalNode(frame.id)?.internals.positionAbsolute;
    const x = origin.x - (frameOrigin?.x ?? 0);
    const y = origin.y - (frameOrigin?.y ?? 0);
    const enteringFrame = frame && frame.id !== item.parentId;
    drawLayout(item.id, { position: item.position, dragging: false });
    saveLayout(item.id, {
      x: enteringFrame ? Math.max(12, x) : x,
      y: enteringFrame ? Math.max(48, y) : y,
      parentId,
    });
  }

  async function send(id, text, submittedDraft, files, options) {
    if (activeRequests.current.has(id)) return;
    activeRequests.current.add(id);
    let userSaved = false;
    setChatActivity(current => ({ ...current, [id]: [] }));
    setRunning(current => ({ ...current, [id]: { kind: 'chat', text: '', status: 'Подключение к Codex…' } }));
    try {
      await streamChat(id, { text, files, options }, event => {
        if (event.node) mergeNode(event.node);
        if (event.type === 'node' && !userSaved) {
          userSaved = true;
          setChatDrafts(current => {
            if (current[id] !== submittedDraft) return current;
            const next = { ...current };
            delete next[id];
            return next;
          });
          setChatFiles(current => ({ ...current, [id]: (current[id] || []).filter(file => !files.includes(file)) }));
        }
        if (event.type === 'delta' || event.type === 'status') {
          setRunning(current => ({
            ...current,
            [id]: event.type === 'delta'
              ? { ...current[id], text: (current[id]?.text || '') + event.text }
              : { ...current[id], status: event.text },
          }));
        }
        if (event.type === 'activity') {
          setChatActivity(current => {
            const items = [...(current[id] || [])];
            const updated = event.activity;
            const position = items.findIndex(item => item.kind === updated.kind && item.id === updated.id);
            if (position === -1) items.push(updated);
            else items[position] = updated;
            return { ...current, [id]: items };
          });
        }
        if (event.type === 'approval' || event.type === 'question') {
          const field = event.type === 'approval' ? 'approvals' : 'questions';
          const request = event[event.type];
          updateInteractions(id, field, items => {
            const remaining = items.filter(item => item.id !== request.id);
            return request.resolved ? remaining : [...remaining, request];
          });
        }
        if (event.type === 'done') {
          if (event.interrupted) notify('Ответ остановлен');
          setRunning(current => {
            const next = { ...current };
            delete next[id];
            return next;
          });
        }
      });
    } catch (error) {
      notify(error.message, true);
    } finally {
      finishRequest(id);
    }
  }

  async function stop(id) {
    setRunning(current => current[id] ? { ...current, [id]: { ...current[id], stopping: true } } : current);
    try {
      await api('/chat/' + id + '/stop', 'POST', {});
    } catch (error) {
      if (activeRequests.current.has(id)) notify(error.message, true);
      setRunning(current => current[id] ? { ...current, [id]: { ...current[id], stopping: false } } : current);
    }
  }

  function updateInteractions(id, field, update) {
    setRunning(current => {
      const run = current[id];
      return run ? { ...current, [id]: { ...run, [field]: update(run[field] || []) } } : current;
    });
  }

  async function respondToInteraction(id, field, endpoint, requestId, response) {
    const setSubmitting = submitting => updateInteractions(id, field, items =>
      items.map(item => item.id === requestId ? { ...item, submitting } : item));
    setSubmitting(true);
    try {
      await api('/chat/' + id + '/' + endpoint, 'POST', { id: requestId, ...response });
      updateInteractions(id, field, items => items.filter(item => item.id !== requestId));
    } catch (error) {
      setSubmitting(false);
      if (activeRequests.current.has(id)) notify(error.message, true);
    }
  }

  function finishRequest(id) {
    activeRequests.current.delete(id);
    setRunning(current => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  }

  async function convert(id) {
    if (activeRequests.current.has(id)) return;
    activeRequests.current.add(id);
    setRunning(current => ({ ...current, [id]: { kind: 'convert', status: 'Codex сжимает переписку…' } }));
    try {
      const note = await api('/chat/' + id + '/convert', 'POST', {});
      mergeNode(note);
      setSelectedId(current => current === id ? null : current);
      notify('Markdown-заметка сохранена. Чат в архиве');
    } catch (error) {
      notify(error.message, true);
    } finally {
      finishRequest(id);
    }
  }

  async function reopen(node) {
    try {
      mergeNode(await api('/nodes/' + node.id, 'PATCH', { archived: false }));
      notify('Чат вернулся в работу');
    } catch (error) {
      notify(error.message, true);
    }
  }

  function reveal(id, artifact = true) {
    api('/reveal', 'POST', id ? { id, artifact } : {}).catch(error => notify(error.message, true));
  }

  async function seed() {
    if (seeding || boardRef.current.nodes.length) return;
    setSeeding(true);
    async function add(kind, title, parentId, x, y, width, height) {
      const item = await api('/nodes', 'POST', { kind, title, parentId, x, y, width, height });
      mergeNode(item);
      return item;
    }
    try {
      const site = await add('frame', 'Сайт продукта', null, 36, 36, 798, 516);
      const design = await add('frame', 'Дизайн', site.id, 26, 64, 331, 270);
      const development = await add('frame', 'Разработка', site.id, 440, 64, 331, 270);
      const first = await add('chat', 'Главная страница', design.id, 38, 73, 254, 110);
      const second = await add('chat', 'Сборка интерфейса', development.id, 38, 73, 254, 110);
      await add('chat', 'План запуска', site.id, 26, 369, 254, 110);
      connect({ source: first.id, target: second.id });
      requestAnimationFrame(() => flow.fitView({ duration: 260, padding: 0.17, maxZoom: 1 }));
    } catch (error) {
      notify(error.message, true);
    } finally {
      setSeeding(false);
    }
  }

  const graphNodes = rankedNodes.map(node => {
    const expanded = inlineId === node.id;
    const width = expanded ? editorWidth : node.width;
    const height = expanded ? editorHeight : node.archived && node.artifactPath ? Math.max(node.height, 220) : node.height;
    return {
      id: node.id,
      type: node.kind,
      position: { x: node.x, y: node.y },
      parentId: node.parentId || undefined,
      selected: node.id === selectedId,
      deletable: false,
      draggable: mode === 'select',
      dragHandle: node.kind === 'frame' ? '.frame-heading' : mediaKinds.has(node.kind)
        ? '.media-node-heading' : expanded ? '.chat-card-heading' : undefined,
      zIndex: node.kind === 'frame' ? Math.min(node.depth, 9) : expanded ? 26 : 20,
      style: { width, height },
      data: {
        node,
        childCount: childCounts.get(node.id) ?? 0,
        saveSticky: (id, text) => saveStickyContent(id, 'text', text),
        saveStickyColor: (id, color) => saveStickyContent(id, 'color', color),
        saveStickyTitle: (id, title) => saveStickyField(id, 'title', title),
        openMarkdown,
        openNote,
        markdownRevision: markdownRevisions[node.id] ?? 0,
        focusSticker: node.id === newSticker && node.id === selectedId,
        target: node.id === targetId,
        linkStart: linkStart === node.id,
        run: running[node.id],
        activity: chatActivity[node.id],
        placing: mode !== 'select',
        expanded,
        narrow: editorWidth < 390,
        large: expanded && largeEditor,
        resizeChat: id => setLargeChatId(current => current === id ? null : id),
        send,
        stop,
        decideApproval: (id, requestId, decision) => respondToInteraction(id, 'approvals', 'approval', requestId, { decision }),
        answerQuestion: (id, requestId, answers) => respondToInteraction(id, 'questions', 'questions', requestId, { answers }),
        convert,
        close: closeChat,
        showDetails: () => setDetailsOpen(value => !value),
        open,
        resize,
        resizeEnd,
      },
    };
  });

  const graphEdges = board.edges.map(edge => ({
    ...edgeOptions, ...edge,
    selected: edge.id === edgeId,
    markerEnd: edgeOptions.markerEnd,
  }));

  // Board renders update node content. Pointer gestures update only the canvas store.
  useLayoutEffect(() => {
    const { nodeLookup, setNodes } = flowStore.getState();
    setNodes(graphNodes.map(node => withDraftGeometry({
      ...node,
      measured: nodeLookup.get(node.id)?.measured,
    }, layoutDrafts.current.get(node.id))));
  }, [flowStore, graphNodes]);

  const canvasFooter = (
    <div ref={canvasFoot} className={`canvas-foot${edgeId ? ' canvas-foot-edge' : ''}`}>
      <span className="canvas-status"><span />{ready ? 'Локальная доска' : 'Подключение…'}</span>
      <nav className="tool-dock" aria-label="Инструменты канваса">
        {tools.map(({ id, Icon, key, label, chatPreset }) => {
          const name = chatPreset ? 'Чат ' + label : label;
          return (
            <button type="button" key={id} title={key ? `${name} (${key})` : name} aria-label={name}
              aria-keyshortcuts={key} aria-pressed={id === 'markdown' ? undefined : toolId === id}
              data-chat-preset={chatPreset} disabled={!ready || seeding}
              onClick={() => id === 'markdown' ? openMarkdownPicker() : changeMode(toolId === id ? 'select' : id)}>
              <Icon size={20} strokeWidth={1.8} aria-hidden="true" /><span>{label}</span>
              {key && <span className="tool-key" aria-hidden="true">{key}</span>}
            </button>
          );
        })}
      </nav>
      <div className="canvas-controls">
        {edgeId && <button className="button outline" type="button" onClick={() => {
          saveEdges(board.edges.filter(edge => edge.id !== edgeId));
          setEdgeId(null);
        }}>Удалить связь</button>}
        <ZoomControls graph={showGraph} />
      </div>
    </div>
  );

  const canvasView = (
    <main className="work-area">
      <Inspector key={board.root} board={board} title={boardTitle} node={inspectorNode} run={running[selectedId]}
        visible={inspectorVisible} closeNavigator={() => setNavigatorOpen(false)}
        close={detailsOpen ? () => setDetailsOpen(false) : closeChat} open={showGraph ? openFromGraph : id => open(id, true)}
        onOpenMarkdown={openMarkdown}
        onContextMenu={(event, id) => openContextMenu(event, [id])}
        create={(kind, parent) => kind === 'sticky' ? addSticker(parent) : makeDialog(kind, parent)}
        reveal={reveal} rename={node => setDialog({
          kind: node.kind, node, parent: board.nodes.find(item => item.id === node.parentId),
        })}
        reopen={reopen} />
      <section ref={canvas} className={`canvas-panel mode-${mode}${inlineId && compactCanvas ? ' canvas-writing' : ''}`}
        aria-label="Канвас" data-ready={ready} onKeyDownCapture={canvasContextKey}
        onPointerMove={event => {
          canvasPointer.current = event.target.closest('.board-flow') ? { x: event.clientX, y: event.clientY } : null;
        }}
        onPointerLeave={() => { canvasPointer.current = null; }}
        onDragOver={event => {
          if (ready && !dialog && Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
        }}
        onDrop={event => {
          if (!ready || dialog || !event.dataTransfer.files.length) return;
          event.preventDefault();
          const files = Array.from(event.dataTransfer.files).filter(canvasFileKind);
          if (files.length) addFiles(files, showGraph ? canvasInsertionPoint()
            : flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
        }}>
        <input ref={markdownPicker} type="file" accept=".md,.markdown,text/markdown" multiple hidden
          onChange={event => {
            const files = Array.from(event.target.files).filter(file => canvasFileKind(file) === 'markdown');
            if (files.length) addFiles(files, markdownPosition.current || canvasInsertionPoint());
            event.target.value = '';
          }} />
        <button type="button" className="canvas-navigator-toggle" aria-label="Папки и карточки"
          title="Папки и карточки" aria-controls="canvas-inspector" aria-expanded={inspectorVisible}
          onClick={() => setNavigatorOpen(true)}>
          <PanelLeft size={16} aria-hidden="true" />
          <span>Папки и карточки</span>
        </button>
        <ChatDraftsContext.Provider value={draftContext}>
          <ReactFlow className="board-flow" aria-hidden={showGraph || undefined} inert={showGraph || undefined}
            colorMode="dark" edges={graphEdges} nodeTypes={nodeTypes} defaultEdgeOptions={edgeOptions}
            minZoom={0.25} maxZoom={2.25} panOnDrag={mode === 'select' ? [0, 1, 2] : [1, 2]}
            zoomOnDoubleClick={false} selectNodesOnDrag={false} elevateNodesOnSelect={false}
            deleteKeyCode={null} proOptions={{ hideAttribution: true }}
            onNodesChange={changes => {
              for (const change of changes) {
                if (change.type === 'position' && change.position && change.dragging) {
                  drawLayout(change.id, { position: change.position, dragging: true });
                }
              }
            }}
            onPaneClick={event => {
              if (placementModes.has(mode)) placeAt(event, mode, activeTool.chatPreset);
              else { closeChat(); setEdgeId(null); }
            }}
            onDoubleClick={event => {
              if (ready && mode === 'select' && event.target.classList.contains('react-flow__pane')) placeAt(event, 'chat');
            }}
            onNodeClick={clickNode}
            onNodeContextMenu={(event, item) => openContextMenu(event, [item.id])}
            onNodeDoubleClick={(event, item) => {
              if (mode !== 'select') return;
              if (canEditMarkdown(item.data.node)) openMarkdown(item.id);
              else if (item.type === 'frame' && !event.target.closest('.frame-heading')) placeAt(event, 'chat');
            }}
            onNodeDrag={(_, item) => {
              dragItem.current = item;
              scheduleLayoutFrame();
            }}
            onNodeDragStop={dragStop}
            onEdgeClick={(_, edge) => { setEdgeId(edge.id); setSelectedId(null); }}
            onEdgeContextMenu={(event, edge) => openContextMenu(event, [...new Set([edge.source, edge.target])])}
            onConnect={connect}
            onPaneContextMenu={event => event.preventDefault()}>
            <Background gap={24} size={1.2} color="var(--canvas-grid)" />
          </ReactFlow>
        </ChatDraftsContext.Provider>

        {ready && !board.nodes.length && mode === 'select' && (
          <div className="canvas-empty">
            <div className="empty-emblem">
              <div className="empty-outline"><Folder size={26} strokeWidth={1.6} /></div>
              <span><MessageSquare size={18} strokeWidth={1.8} /></span>
            </div>
            <h1>Пустая доска</h1>
            <p>Создай рамку, чтобы начать собирать чаты и Markdown-файлы в одной папке.</p>
            <div>
              <button className="button primary" type="button" disabled={seeding} onClick={() => changeMode('frame')}><Plus size={17} /> Создать рамку</button>
              <button className="button outline" type="button" disabled={seeding} onClick={seed}>{seeding ? 'Создаём…' : 'Открыть пример'} <ArrowUpRight size={15} /></button>
            </div>
          </div>
        )}

        {toolHints[mode] && (
          <div className="placement-hint">
            {mode === 'link' && linkStart ? 'Выбери вторую карточку' : toolHints[mode]} <kbd>Esc</kbd>
          </div>
        )}
        {showGraph ? (
          <ReactFlowProvider>
            <GraphView boardKey={board.root} nodes={noteGraph.nodes} edges={noteGraph.edges} onOpen={openFromGraph} />
            {canvasFooter}
          </ReactFlowProvider>
        ) : canvasFooter}
      </section>

    </main>
  );

  return (
    <div className="app" inert={switchingCanvas || undefined}>
      <header className="app-header">
        <div className="header-workspace">
          <Brand />
          <WorkspaceSwitcher workspaces={workspaces} activeId={workspaceId}
            onSwitch={selectCanvas} onCreate={createCanvas} available={catalogReady}
            listError={workspaceListError} onRetry={loadWorkspaces} />
        </div>
        <div className="header-actions">
          <button type="button" className="button outline header-folder" disabled={!ready} onClick={() => reveal()}><FolderOpen size={16} /> <span>Папка доски</span></button>
          <a className="button outline header-export" href={workspaceAPIPath('/canvas')} download><ArrowDownToLine size={15} /> <span>Экспорт .canvas</span></a>
        </div>
      </header>

      <MarkdownEditor documents={markdownDocuments} activeIds={activeMarkdownIds}
        focusedId={canvasFocused ? null : focusedTab} noteLinks={noteLinks}
        backlinksById={backlinksById} backlinksStatus={linkedNotes.status} onOpenBacklink={openMarkdown}
        savedDrafts={savedWorkspace?.markdown} workspaceSwitchRef={workspaceSwitchRef}
        onClose={tabId => dispatchWorkspace({ type: 'close', tabId })}
        onSaved={onMarkdownSaved}>
        {({ renderDocument, requestClose, isDirty, isSaving }) => (
          <WorkspaceView panes={workspace.panes.map(pane => ({
            ...pane,
            tabs: pane.tabs.map(id => id === CANVAS_TAB_ID
              ? { id, title: workspaceId === 'default' ? 'Канвас' : workspaceTitle, kind: 'canvas' }
              : { id, title: nodesById.get(id)?.title ?? 'Markdown', kind: 'markdown', dirty: isDirty(id), saving: isSaving(id) }),
          }))} focusedPane={workspace.focusedPane} canvas={canvasView} renderDocument={renderDocument}
            onFocusPane={paneId => dispatchWorkspace({ type: 'focus', paneId })}
            onSelect={(paneId, tabId) => dispatchWorkspace({ type: 'select', paneId, tabId })}
            onClose={requestClose}
            onSplit={tabId => dispatchWorkspace({ type: 'split', tabId })}
            onMerge={() => dispatchWorkspace({ type: 'merge' })}
            onMove={(tabId, paneId) => dispatchWorkspace({ type: 'move', tabId, paneId })} />
        )}
      </MarkdownEditor>

      {contextNodes?.length > 0 && (
        <CanvasContextMenu menu={contextMenu} nodes={contextNodes} reveal={reveal} close={closeContextMenu} />
      )}
      {toast && (
        <div className={`toast${toast.error ? ' toast-error' : ''}`} role={toast.error ? 'alert' : 'status'}>
          {!toast.error && <Check size={17} />}<span>{toast.message}</span>
          <button className="icon-btn" type="button" aria-label="Закрыть уведомление" onClick={() => setToast(null)}><X size={15} /></button>
        </div>
      )}
      {dialog && <NameDialog dialog={dialog} pending={savingDialog} submit={submitTitle} close={() => setDialog(null)} />}
    </div>
  );
}
