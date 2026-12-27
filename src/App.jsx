import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Background, MarkerType, MiniMap, ReactFlow, ReactFlowProvider, SelectionMode, useReactFlow, useStore, useStoreApi } from '@xyflow/react';
import { ArrowDownToLine, ArrowUpRight, Check, File as FileIcon, FileText, Folder, FolderOpen,
  Hand, Image, LayoutDashboard, Link2, Map as MapIcon, Maximize, MessageSquare, Minus, Mouse, MousePointer2, Network, PanelLeft, Plus, StickyNote, Touchpad, X } from 'lucide-react';
import { api, absolutePosition, byDepth, canvasFileKind, dimensions, frameAt, frameTargets,
  importCanvasFile, placeInFrame, streamChat } from './board.js';
import { nodeTypes } from './CanvasNodes.jsx';
import { hasStickerDraft } from './MediaNodes.jsx';
import ChatTab, { ChatDraftsContext, ChatRunsContext } from './ChatPanel.jsx';
import { useModelCatalog } from './RunOptions.jsx';
import { turnOptions } from './chat-run-options.js';
import { linkedSources } from './chat-sources.js';
import CanvasContextMenu, { isContextMenuKey } from './CanvasContextMenu.jsx';
import RemoveCardsDialog from './RemoveCardsDialog.jsx';
import { canHideCard, canTrashFile, isRemovalKey } from './canvas-removal.js';
import { SelectionColors } from './CanvasColorPalette.jsx';
import { canvasStroke, canvasTint } from './canvas-colors.js';
import Inspector from './Inspector.jsx';
import GraphView, { GRAPH_FIT_OPTIONS } from './GraphView.jsx';
import MarkdownEditor from './MarkdownEditor.jsx';
import Brand from './Brand.jsx';
import WorkspaceSwitcher from './WorkspaceSwitcher.jsx';
import ThemeSwitcher, { useAppearance } from './ThemeSwitcher.jsx';
import ThemeScene from './ThemeScene.jsx';
import WorkspaceLinkDialog from './WorkspaceLinkDialog.jsx';
import WorkspacePanes from './WorkspacePanes.jsx';
import { createNoteLinkIndex } from './note-links.js';
import { chatPresets } from './chat-presets.js';
import { workspaceAPIPath, workspaceCatalog, workspaceId, workspacePageURL } from './workspace-api.js';
import { saveWorkspaceSession } from './workspace-session.js';
import { CANVAS_TAB_ID, restoreWorkspace, updateWorkspace } from './workspace-tabs.js';

const tools = [
  { id: 'select', label: 'Курсор', key: 'V', Icon: MousePointer2 },
  { id: 'hand', label: 'Рука', key: 'H', Icon: Hand },
  ...chatPresets.map(({ id, label, key }) => ({ id, label, key, chatPreset: id, Icon: MessageSquare })),
  { id: 'sticky', label: 'Стикер', key: '5', Icon: StickyNote },
  { id: 'frame', label: 'Папка', Icon: Folder },
  { id: 'workspace', label: 'Доска', Icon: LayoutDashboard },
  { id: 'chat', label: 'Чат', Icon: MessageSquare },
  { id: 'markdown', label: 'Markdown', Icon: FileText },
  { id: 'link', label: 'Связь', key: 'L', Icon: Link2 },
  { id: 'graph', label: 'Граф', Icon: Network },
];

const toolHints = {
  frame: 'Нажми на канвас или внутри нужной папки',
  chat: 'Нажми на канвас или внутри нужной папки',
  sticky: 'Нажми, чтобы поставить стикер',
  workspace: 'Нажми, где оставить ссылку на новую или существующую доску',
  link: 'Выбери карточку, из которой идёт связь',
};

const placementModes = new Set(['frame', 'chat', 'sticky', 'workspace']);
const mediaKinds = new Set(['sticky', 'markdown', 'image', 'folder', 'file', 'workspace']);
const icons = { frame: Folder, folder: Folder, file: FileIcon, chat: MessageSquare, sticky: StickyNote, markdown: FileText, image: Image };
const workspaceSuffix = workspaceId === 'default' ? '' : ':' + workspaceId;
const draftStorageKey = 'codex-canvas-chat-drafts' + workspaceSuffix;
const optionsStorageKey = 'codex-canvas-run-options' + workspaceSuffix;
const tabsStorageKey = 'codex-canvas-tabs' + workspaceSuffix;
const tabOrder = new Intl.Collator('ru', { numeric: true });
const nativeContextTargets = 'a, input, textarea, select, [contenteditable="true"]';

function readWorkspace(tabs) {
  try {
    return restoreWorkspace(tabs ?? JSON.parse(localStorage.getItem(tabsStorageKey)));
  } catch {
    return restoreWorkspace(tabs);
  }
}

function readNavigationMode() {
  try {
    const saved = localStorage.getItem('codex-canvas-navigation');
    if (saved === 'mouse' || saved === 'trackpad') return saved;
  } catch {
    // The preference remains usable in memory.
  }
  return /Mac/u.test(navigator.platform) ? 'trackpad' : 'mouse';
}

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

const edgeOptions = {
  type: 'smoothstep',
  zIndex: 12,
  style: { stroke: 'var(--canvas-edge)', strokeWidth: 1.8 },
  markerEnd: { type: MarkerType.ArrowClosed, width: 15, height: 15, color: 'var(--canvas-edge)' },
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

function boardFitOptions(footer) {
  // The tool dock wraps onto two rows on a laptop or in a split pane.
  return { maxZoom: 1, padding: { x: 0.08, top: '36px', bottom: (footer?.offsetHeight ?? 60) + 40 + 'px' } };
}

// Cards live in the React Flow store. Keep event handlers stable there, but
// always dispatch to the latest committed workspace, drafts and link index.
function useStableActions(actions) {
  const latest = useRef(actions);
  useLayoutEffect(() => { latest.current = actions; });
  const [handlers] = useState(() => Object.fromEntries(
    Object.keys(actions).map(key => [key, (...args) => latest.current[key](...args)]),
  ));
  return handlers;
}

function ZoomControls({ graph, canvasFoot, navigation, changeNavigation, minimap, toggleMinimap }) {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const percent = useStore(state => Math.round(state.transform[2] * 100));
  const fitLabel = graph ? 'Показать весь граф' : 'Показать всю доску';
  return (
    <div className="zoom-controls" aria-label="Масштаб">
      <button type="button" className="icon-btn" title="Уменьшить" aria-label="Уменьшить" onClick={() => zoomOut({ duration: 180 })}><Minus size={16} /></button>
      <span>{percent}%</span>
      <button type="button" className="icon-btn" title="Увеличить" aria-label="Увеличить" onClick={() => zoomIn({ duration: 180 })}><Plus size={16} /></button>
      <i />
      {!graph && <>
        <button type="button" className="icon-btn" title={navigation === 'trackpad' ? 'Трекпад: прокрутка перемещает доску. Переключить на мышь' : 'Мышь: колесо меняет масштаб. Переключить на трекпад'}
          aria-label={navigation === 'trackpad' ? 'Режим трекпада. Переключить на мышь' : 'Режим мыши. Переключить на трекпад'}
          onClick={() => changeNavigation(navigation === 'trackpad' ? 'mouse' : 'trackpad')}>
          {navigation === 'trackpad' ? <Touchpad size={16} /> : <Mouse size={16} />}
        </button>
        <button type="button" className="icon-btn" title="Мини-карта (M)" aria-label="Мини-карта" aria-pressed={minimap} onClick={toggleMinimap}><MapIcon size={16} /></button>
      </>}
      <button type="button" className="icon-btn" title={fitLabel} aria-label={fitLabel}
        onClick={() => fitView({ ...(graph ? GRAPH_FIT_OPTIONS : boardFitOptions(canvasFoot.current)), duration: 260 })}><Maximize size={15} /></button>
    </div>
  );
}

function NameDialog({ dialog, pending, submit, close }) {
  const inputRef = useRef(null);
  const cancelRef = useRef(null);
  const deleting = dialog.kind === 'trash';
  const title = dialog.kind === 'frame' ? 'Новая папка' : 'Новый чат';
  const Icon = deleting ? Folder : icons[dialog.kind];
  const preset = chatPresets.find(item => item.id === dialog.chatPreset);
  useEffect(() => {
    (inputRef.current ?? cancelRef.current)?.focus();
    inputRef.current?.select();
  }, []);
  return (
    <div className="modal-backdrop" onMouseDown={event => {
      if (event.target === event.currentTarget && !pending) close();
    }}>
      <form className="name-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title"
        onSubmit={event => { event.preventDefault(); submit(inputRef.current?.value); }}>
        <div className="dialog-head">
          <span className="dialog-icon"><Icon size={20} /></span>
          <button type="button" title="Закрыть" aria-label="Закрыть окно" className="icon-btn" onClick={close} disabled={pending}><X size={18} /></button>
        </div>
        <h2 id="dialog-title">{deleting ? 'Удалить папку «' + dialog.title + '»?'
          : dialog.node ? 'Переименовать' : preset ? title + ' · ' + preset.label : title}</h2>
        {deleting ? <>
          <p><FolderOpen size={15} />{dialog.path}</p>
          <p>Папка и всё её содержимое переместятся в Корзину macOS.</p>
        </> : <>
          <p><FolderOpen size={15} />{dialog.parent?.path || 'Корень папки'}</p>
          <label htmlFor="item-name">Название</label>
          <input id="item-name" ref={inputRef} required maxLength={100}
            defaultValue={dialog.node?.title || ''} placeholder={dialog.kind === 'frame' ? 'Например, Дизайн' : 'Например, Главная страница'} />
        </>}
        {dialog.error && <div className="dialog-error" role="alert">{dialog.error}</div>}
        <div className="dialog-actions">
          <button type="button" ref={cancelRef} className="button outline" onClick={close} disabled={pending}>Отмена</button>
          <button type="submit" className={deleting ? 'button danger' : 'button primary'} disabled={pending}>{deleting
            ? pending ? 'Перемещаем…' : 'В Корзину'
            : pending ? 'Сохранение…' : dialog.node ? 'Сохранить' : 'Создать'}</button>
        </div>
      </form>
    </div>
  );
}

export default function App(props) {
  return <ReactFlowProvider><WorkspaceApp {...props} /></ReactFlowProvider>;
}

function WorkspaceApp({ initialBoard, initialWorkspaces, savedWorkspace }) {
  const appearance = useAppearance();
  const flow = useReactFlow();
  const flowStore = useStoreApi();
  const [board, setBoard] = useState(initialBoard);
  const [selectedIds, setSelectedIds] = useState([]);
  const selection = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedId = selectedIds.length === 1 ? selectedIds[0] : null;
  const [openedChatId, setOpenedChatId] = useState(null);
  function setSelectedId(id) {
    setSelectedIds(current => {
      const next = typeof id === 'function' ? id(current.length === 1 ? current[0] : null) : id;
      return next ? [next] : [];
    });
  }
  const [largeChatId, setLargeChatId] = useState(null);
  const [edgeId, setEdgeId] = useState(null);
  const edgePoint = useRef(null);
  const [toolId, setToolId] = useState('select');
  const activeTool = tools.find(tool => tool.id === toolId);
  const mode = activeTool.chatPreset ? 'chat' : toolId;
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [navigation, setNavigation] = useState(readNavigationMode);
  const [minimap, setMinimap] = useState(false);
  const panning = mode === 'hand' || spaceHeld;
  const [workspace, dispatchWorkspace] = useReducer(updateWorkspace, savedWorkspace?.tabs, readWorkspace);
  const chatScrollPositions = useRef(new Map());
  const [workspaces, setWorkspaces] = useState(initialWorkspaces);
  const [workspaceListError, setWorkspaceListError] = useState('');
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
  const hasChats = useMemo(() => board.nodes.some(node => node.kind === 'chat' && !node.archived), [board.nodes]);
  const catalog = useModelCatalog(hasChats);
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
    catalog,
    drafts: chatDrafts,
    changeDraft: changeChatDraft,
    files: chatFiles,
    changeFiles: changeChatFiles,
    options: runOptions,
    changeOptions: changeRunOptions,
  }), [catalog, chatDrafts, chatFiles, runOptions, changeChatDraft, changeChatFiles, changeRunOptions]);
  const [canvasSize, setCanvasSize] = useState({ width: 900, height: 640 });
  const [targetId, setTargetId] = useState(null);
  const [running, setRunning] = useState({});
  const [chatActivity, setChatActivity] = useState({});
  const [chatHistoryStatus, setChatHistoryStatus] = useState({});
  const chatRuns = useMemo(() => ({ running, chatActivity, chatHistoryStatus }), [running, chatActivity, chatHistoryStatus]);
  const historyRequests = useRef(new Map());
  const [toast, setToast] = useState(null);
  const [seeding, setSeeding] = useState(false);
  const [newSticker, setNewSticker] = useState(null);
  // The folder tree and editor tabs retain cards removed from the canvas.
  const visibleNodes = useMemo(() => board.nodes.filter(node => !node.hidden), [board.nodes]);
  const rankedNodes = useMemo(() => byDepth(visibleNodes), [visibleNodes]);
  const targets = useMemo(() => frameTargets(rankedNodes), [rankedNodes]);
  const childCounts = useMemo(() => {
    const counts = new Map();
    for (const { parentId } of visibleNodes) {
      if (parentId) counts.set(parentId, (counts.get(parentId) ?? 0) + 1);
    }
    return counts;
  }, [visibleNodes]);
  const contextByChat = useMemo(() => {
    const nodes = new Map(board.nodes.map(node => [node.id, node]));
    const incoming = new Map();
    for (const edge of board.edges) {
      const source = nodes.get(edge.source);
      const target = nodes.get(edge.target);
      if (!source || source.kind === 'workspace' || target?.kind !== 'chat' || target.archived) continue;
      if (!incoming.has(target.id)) incoming.set(target.id, []);
      const sources = incoming.get(target.id);
      if (!sources.some(item => item.id === source.id)) sources.push(source);
    }
    return incoming;
  }, [board.nodes, board.edges]);
  const selected = selectedId && visibleNodes.find(node => node.id === selectedId);
  useEffect(() => {
    setOpenedChatId(current => current === selectedId ? current : null);
  }, [selectedId]);
  const showGraph = mode === 'graph';
  const currentWorkspace = workspaces.find(item => item.id === workspaceId);
  const workspaceTitle = currentWorkspace?.title
    ?? board.root.split(/[\\/]/).filter(Boolean).at(-1) ?? 'Рабочая папка';
  const boardTitle = showGraph ? 'Граф связей' : workspaceTitle;
  const inspectorNode = showGraph || navigatorOpen ? null : selected;
  const inspectorVisible = navigatorOpen || Boolean(inspectorNode && (inspectorNode.kind === 'frame' || detailsOpen));
  const linkDocuments = useMemo(() => mergeNoteDocuments(board.nodes, linkedNotes.documents), [board.nodes, linkedNotes.documents]);
  const overviewHeadings = useMemo(() => new Map(linkedNotes.documents.map(note => [note.id, note.heading])), [linkedNotes.documents]);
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
    ? graphWithNotes(visibleNodes, board.edges, linkDocuments.filter(note => !nodesById.get(note.id)?.hidden), linkedNotes.edges)
    : null, [showGraph, visibleNodes, board.edges, linkDocuments, linkedNotes.edges, nodesById]);
  const noteLocations = useMemo(() => JSON.stringify(board.nodes.filter(node => node.kind === 'frame' || canEditMarkdown(node))
    .map(node => [node.id, node.title, node.path, node.artifactPath, node.parentId])), [board.nodes]);
  const activeTabs = workspace.panes.map(pane => pane.activeId);
  const focusedTab = workspace.panes.find(pane => pane.id === workspace.focusedPane)?.activeId;
  const canvasVisible = activeTabs.includes(CANVAS_TAB_ID);
  const canvasFocused = focusedTab === CANVAS_TAB_ID;
  const tabItems = useMemo(() => Array.from(nodesById.values())
    .filter(node => node.kind === 'chat' || canEditMarkdown(node))
    .map(node => ({ id: node.id, title: node.title, kind: canEditMarkdown(node) ? 'markdown' : 'chat' }))
    .sort((a, b) => tabOrder.compare(a.title, b.title)), [nodesById]);
  const markdownDocuments = workspace.panes.flatMap(pane => pane.tabs.map(id => nodesById.get(id)).filter(canEditMarkdown));
  const activeMarkdownIds = activeTabs.filter(id => canEditMarkdown(nodesById.get(id)));
  const activeMarkdownKey = activeMarkdownIds.join(',');
  const inlineId = selected?.kind === 'chat' && openedChatId === selected.id && !canEditMarkdown(selected)
    && (mode === 'select' || mode === 'hand') ? selected.id : null;
  const compactCanvas = canvasSize.width < 450;
  const largeEditor = Boolean(inlineId && largeChatId === inlineId);
  const editorWidth = Math.min(largeEditor ? 720 : 430, Math.max(285, canvasSize.width - 36));
  const imageContext = contextByChat.get(inlineId)?.some(source => source.kind === 'image');
  const editorHeight = Math.min(largeEditor ? 660 : imageContext ? 528 : 418, Math.max(295, canvasSize.height - 100));
  const toastTimer = useRef(null);
  const [canvasFitPending, setCanvasFitPending] = useState(visibleNodes.length > 0);
  const initialFit = useRef(canvasFitPending);
  const initialChatsLoaded = useRef(false);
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
  const contextNodes = contextMenu?.ids.map(id => nodesById.get(id)).filter(Boolean);
  const contextEdge = contextMenu?.edgeId && board.edges.find(edge => edge.id === contextMenu.edgeId);
  const selectedEdge = edgeId && board.edges.find(edge => edge.id === edgeId);
  const colorItems = selectedEdge ? [selectedEdge] : selectedIds.map(id => nodesById.get(id)).filter(Boolean);
  const [folderChats, setFolderChats] = useState({ status: 'loading', chats: [] });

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
    } catch (error) {
      setWorkspaceListError(error.message);
    }
  }, []);

  async function switchFolder(chooseWorkspace) {
    if (switchingCanvasRef.current) return;
    if (activeRequests.current.size) throw new Error('Дождись завершения работы Codex, прежде чем менять папку.');
    switchingCanvasRef.current = true;
    setSwitchingCanvas(true);
    try {
      await workspaceSwitchRef.current.flush();
      await Promise.all([...nodeWrites.current.values(), edgeWrite.current]);
      const targetId = await chooseWorkspace();
      if (targetId === workspaceId) {
        setNavigatorOpen(true);
        setSwitchingCanvas(false);
        switchingCanvasRef.current = false;
        refreshFolderContents(true);
        return;
      }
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

  function selectFolder(id) {
    if (id !== workspaceId) switchFolder(() => id).catch(error => notify(error.message, true));
    else {
      setNavigatorOpen(true);
      refreshFolderContents(true);
    }
  }

  function createFolder(title, template) {
    return switchFolder(async () => {
      const { workspace } = await workspaceCatalog({ title, template });
      setWorkspaces(current => [...current, workspace]);
      return workspace.id;
    });
  }

  function openFolder(path) {
    return switchFolder(async () => (await workspaceCatalog({ path })).workspace.id);
  }

  function openWorkspaceLink(node) {
    switchFolder(async () => {
      const { workspaces } = await workspaceCatalog();
      setWorkspaces(workspaces);
      if (!workspaces.some(item => item.id === node.targetWorkspaceId)) throw new Error('Доска недоступна.');
      return node.targetWorkspaceId;
    }).catch(error => notify(error.message, true));
  }

  function addWorkspaceLink(point, targetWorkspaceId) {
    const rootNodes = boardRef.current.nodes.filter(item => !item.parentId && !item.hidden);
    const pos = point ? insertionPosition('workspace', null, point) : {
      x: rootNodes.length ? Math.min(...rootNodes.map(item => item.x)) : 120,
      y: rootNodes.length ? Math.max(...rootNodes.map(item => item.y + item.height)) + 22 : 120,
    };
    if (!canvasFocused) dispatchWorkspace({ type: 'select', tabId: CANVAS_TAB_ID });
    changeMode('select');
    setDialog({ kind: 'workspace', pos, targetWorkspaceId });
    loadWorkspaces();
  }

  function removeWorkspaceLink(node) {
    setDialog({ kind: 'workspace', node });
  }

  function requestRemoval(items, trash = false) {
    if (!items.length) return;
    const node = items.length === 1 ? items[0] : null;
    if (node?.kind === 'workspace') return removeWorkspaceLink(node);
    if (node?.kind === 'frame' || node?.kind === 'folder') {
      setDialog({ kind: 'trash', node, title: node.title, path: boardRef.current.root + '/' + node.path });
      return;
    }
    if (!items.every(canHideCard)) {
      notify('Убери папки и ссылки на доски из выделения. Их можно удалить по отдельности.');
      return;
    }
    setDialog({ kind: 'remove', items, node, trash: trash && canTrashFile(node),
      path: node?.path && boardRef.current.root + '/' + node.path });
  }

  function changeVisibility(items, hidden) {
    if (hidden) return requestRemoval(items);
    return saveVisibility(items, false);
  }

  async function saveVisibility(items, hidden) {
    if (savingDialog) return;
    const ids = items.map(item => item.id);
    const affected = new Set(ids);
    if (hidden) setSavingDialog(true);
    try {
      await queueNodeWrite(ids, async () => {
        await edgeWrite.current;
        const updated = await api('/nodes/visibility', 'PATCH', { ids, hidden });
        const saved = new Map(updated.nodes.map(node => [node.id, node]));
        // A running chat in another card may have advanced during the request.
        setBoard(current => ({
          ...current,
          nodes: current.nodes.map(node => affected.has(node.id) ? saved.get(node.id) : node),
          edges: hidden ? current.edges.filter(edge => !affected.has(edge.source) && !affected.has(edge.target)) : current.edges,
        }));
      });
      if (hidden) {
        setSelectedIds(current => current.filter(id => !affected.has(id)));
        setLinkStart(current => affected.has(current) ? null : current);
        setEdgeId(null);
        setDialog(null);
        notify(items.length === 1 ? 'Карточка убрана с канваса' : 'Карточки убраны с канваса');
      } else {
        locateCard(ids[0]);
        notify('Карточка возвращена на канвас');
      }
    } catch (error) {
      if (hidden) setDialog(current => current && { ...current, error: error.message });
      else notify(error.message, true);
    } finally {
      if (hidden) setSavingDialog(false);
    }
  }

  const removalActions = {
    onVisibility: changeVisibility,
    onTrashFile: node => requestRemoval([node], true),
  };

  async function copyWorkspaceLink(node) {
    try {
      await navigator.clipboard.writeText(new URL(workspacePageURL(node.targetWorkspaceId), location.origin).href);
      notify('Ссылка скопирована. Вставь её на другую доску.');
    } catch {
      notify('Не удалось скопировать ссылку. На другой доске выбери «Доска» → «Существующая».', true);
    }
  }

  async function submitWorkspaceLink(input) {
    if (savingDialog) return;
    setSavingDialog(true);
    const { node, pos } = dialog;
    async function addLink() {
      const result = await api('/workspace-links', 'POST', { ...pos, ...dimensions('workspace'), ...input });
      setWorkspaces(result.workspaces);
      mergeNode(result.node);
      setDialog(null);
      open(result.node.id);
      return result.node.targetWorkspaceId;
    }
    try {
      if (node) {
        await Promise.all([nodeWrites.current.get(node.id), edgeWrite.current]);
        await api('/workspace-links/' + node.id, 'DELETE', {});
        setBoard(current => ({
          ...current, nodes: current.nodes.filter(item => item.id !== node.id),
          edges: current.edges.filter(edge => edge.source !== node.id && edge.target !== node.id),
        }));
        setDialog(null);
        closeChat();
        notify('Ссылка убрана. Доска сохранена.');
      } else if (input.targetWorkspaceId) {
        initialFit.current = true;
        await addLink();
        notify('Ссылка добавлена');
      } else {
        await switchFolder(addLink);
      }
    } catch (error) {
      setDialog(current => current && { ...current, error: error.message });
      if (!dialog.node && !input.targetWorkspaceId) notify(error.message, true);
    } finally {
      setSavingDialog(false);
    }
  }

  function openNestedFolder(path) {
    const root = boardRef.current.root;
    if (!root || !path) return;
    const separator = root.startsWith('/') ? '/' : '\\';
    const folderPath = root.endsWith(separator) ? root + path : root + separator + path;
    openFolder(folderPath).catch(error => notify(error.message, true));
  }

  const folderRevision = useRef(0);

  const mergeSyncedNodes = useCallback((nodes, baseline, fit = false) => {
    if (!Array.isArray(nodes) || !nodes.length) return;
    if (fit) {
      const currentIds = new Set(boardRef.current.nodes.map(item => item.id));
      if (nodes.some(node => !currentIds.has(node.id))) initialFit.current = true;
    }
    setBoard(current => {
      const known = new Set(current.nodes.map(node => node.id));
      const additions = nodes.filter(node => !known.has(node.id));
      const byId = new Map(nodes.map(node => [node.id, node]));
      const previous = new Map(baseline.map(node => [node.id, node]));
      const geometry = ['kind', 'parentId', 'x', 'y', 'width', 'height'];
      let changed = additions.length > 0;
      const updated = current.nodes.map(node => {
        const fresh = byId.get(node.id);
        if (!fresh || previous.get(node.id) !== node || layoutDrafts.current.has(node.id)
          || geometry.every(key => node[key] === fresh[key])) return node;
        changed = true;
        return { ...node, ...Object.fromEntries(geometry.map(key => [key, fresh[key]])) };
      });
      return changed ? { ...current, nodes: [...updated, ...additions] } : current;
    });
  }, []);

  const loadFolderChats = useCallback(async (fit = false) => {
    const revision = folderRevision.current;
    const baseline = boardRef.current.nodes;
    setFolderChats(current => ({ ...current, status: 'loading' }));
    try {
      const { chats, nodes } = await api('/project/chats');
      if (revision !== folderRevision.current) return;
      mergeSyncedNodes(nodes, baseline, fit || !initialChatsLoaded.current);
      initialChatsLoaded.current = true;
      setFolderChats({ status: 'ready', chats });
    } catch (error) {
      if (revision === folderRevision.current) setFolderChats(current => ({ ...current, status: 'error', error: error.message }));
    }
  }, [mergeSyncedNodes]);

  useEffect(() => { loadFolderChats(); }, [loadFolderChats]);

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

  async function refreshFolderContents(fit = false) {
    const revision = folderRevision.current;
    const baseline = boardRef.current.nodes;
    try {
      const result = await api('/board');
      if (revision !== folderRevision.current) return;
      mergeSyncedNodes(result.nodes, baseline, fit === true);
    } catch (error) {
      notify(error.message, true);
    }
    await Promise.all([refreshNoteLinks(), loadFolderChats(fit === true)]);
  }

  useEffect(() => {
    refreshNoteLinks();
  }, [noteLocations, showGraph, activeMarkdownKey, refreshNoteLinks]);

  useEffect(() => {
    const refresh = () => refreshNoteLinks();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refreshNoteLinks]);

  useEffect(() => {
    return () => {
      clearTimeout(toastTimer.current);
      if (layoutFrame.current !== null) cancelAnimationFrame(layoutFrame.current);
    };
  }, []);

  useEffect(() => {
    if (!visibleNodes.length || !flow.viewportInitialized || !initialFit.current) return;
    initialFit.current = false;
    // Queue the fit now so React Flow can apply it during the first node measurement.
    flow.fitView(boardFitOptions(canvasFoot.current)).then(() => setCanvasFitPending(false));
  }, [visibleNodes.length, flow.viewportInitialized, flow.fitView]);

  useEffect(() => {
    if (linkedNotes.status !== 'ready' || folderChats.status === 'loading') return;
    // Validate the persisted layout after both folder sources are available.
    // A missing file with unsaved edits must keep its editor and draft.
    const validIds = new Set(tabItems.map(item => item.id));
    for (const [id] of workspaceSwitchRef.current.drafts()) validIds.add(id);
    const missing = id => id !== CANVAS_TAB_ID && !validIds.has(id);
    if (workspace.panes.some(pane => pane.tabs.some(missing)) || workspace.closed.some(item => missing(item.tabId))) {
      dispatchWorkspace({ type: 'restore', validIds });
    }
  }, [linkedNotes.status, folderChats.status, tabItems, workspace]);

  useEffect(() => {
    try { localStorage.setItem(tabsStorageKey, JSON.stringify(workspace)); } catch { /* In-memory tabs still work. */ }
  }, [workspace]);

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
      return !dialog && !switchingCanvasRef.current && canvasFocused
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
      if (!supported.length) {
        const text = clipboard?.getData('text/plain')?.trim();
        if (!text?.startsWith(location.origin + '/?workspace=')) return;
        const target = new URL(text).searchParams.get('workspace');
        if (!target || target === workspaceId || !workspaces.some(item => item.id === target)) return;
        event.preventDefault();
        addWorkspaceLink(canvasInsertionPoint(), target);
        return;
      }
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
  }, [dialog, canvasFocused, workspaces, flow.screenToFlowPosition]);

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
        else if (mode === 'select') { closeChat(); setEdgeId(null); }
        else changeMode('select');
        return;
      }
      if (dialog || event.isComposing || event.target.closest?.('input, textarea, select, [contenteditable], [role="dialog"]')
        || event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (event.code === 'Space' && !showGraph && !event.target.closest?.('button, a')) {
        event.preventDefault();
        setSpaceHeld(true);
        return;
      }
      if (key === 'm' && !showGraph && !event.repeat) {
        setMinimap(value => !value);
        return;
      }
      const tool = key === '1' ? tools[0] : tools.find(item => item.key?.toLowerCase() === key);
      if (tool && !seeding && !event.repeat && !event.shiftKey) {
        event.preventDefault();
        changeMode(tool.id);
      }
      if (!showGraph && isRemovalKey(event)) {
        if (event.target.closest?.('.tree-row, .workspace-tab, .app-header') || document.querySelector('dialog[open]')) return;
        if (!edgeId && !selectedIds.length) return;
        event.preventDefault();
        if (edgeId) {
          saveEdges(boardRef.current.edges.filter(edge => edge.id !== edgeId));
          setEdgeId(null);
        } else {
          const items = boardRef.current.nodes.filter(item => !item.hidden && selection.has(item.id));
          requestRemoval(items);
        }
      }
    }
    function releaseSpace(event) {
      if (!event || event.type === 'blur' || event.code === 'Space') setSpaceHeld(false);
    }
    window.addEventListener('keydown', shortcuts);
    window.addEventListener('keyup', releaseSpace);
    window.addEventListener('blur', releaseSpace);
    return () => {
      window.removeEventListener('keydown', shortcuts);
      window.removeEventListener('keyup', releaseSpace);
      window.removeEventListener('blur', releaseSpace);
    };
  }, [dialog, savingDialog, edgeId, selectedIds, seeding, mode, detailsOpen, navigatorOpen, showGraph, canvasFocused]);

  useEffect(() => {
    try { localStorage.setItem('codex-canvas-navigation', navigation); } catch { /* The preference remains in memory. */ }
  }, [navigation]);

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

  function loadChatHistory(id) {
    if (historyRequests.current.has(id)) return historyRequests.current.get(id);
    if (!boardRef.current.nodes.find(node => node.id === id)?.deferredHistory) return;
    setChatHistoryStatus(current => ({ ...current, [id]: { status: 'loading' } }));
    const request = queueNodeWrite(id, async () => {
      const node = await api('/chat/' + id + '/history', 'POST', {});
      mergeNode(node);
      return node;
    }).then(() => {
      setChatHistoryStatus(current => {
        const next = { ...current };
        delete next[id];
        return next;
      });
    }).catch(error => {
      setChatHistoryStatus(current => ({ ...current, [id]: { status: 'error', error: error.message } }));
    }).finally(() => historyRequests.current.delete(id));
    historyRequests.current.set(id, request);
    return request;
  }

  function open(id, focus = false) {
    setSelectedId(id);
    setOpenedChatId(id);
    setNavigatorOpen(false);
    setEdgeId(null);
    setDetailsOpen(false);
    if (focus) {
      const item = boardRef.current.nodes.find(node => node.id === id);
      if (['frame', 'folder', 'file'].includes(item?.kind)) flow.fitView({ nodes: [{ id }], duration: 230, padding: 0.32, maxZoom: 1 });
    }
  }

  async function openFolderChat(id) {
    const nodes = boardRef.current.nodes;
    const existing = nodes.find(node => node.kind === 'chat' && node.threadId === id);
    try {
      const node = existing ?? await api('/project/chats', 'POST', { id });
      if (!existing) {
        const updated = await api('/board');
        mergeSyncedNodes(updated.nodes, nodes);
      }
      openTab(node.id);
    } catch (error) {
      notify(error.message, true);
    }
  }

  function openFromGraph(id) {
    const node = nodesById.get(id);
    if (node?.kind === 'workspace') return openWorkspaceLink(node);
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

  function openTab(id, paneId) {
    setNavigatorOpen(false);
    closeContextMenu();
    if (openedChatId === id) closeChat();
    dispatchWorkspace({ type: 'open', tabId: id, paneId });
  }

  function openBesideCanvas(id) {
    const other = workspace.panes.find(pane => !pane.tabs.includes(CANVAS_TAB_ID));
    openTab(id, other?.id);
    if (!other) dispatchWorkspace({ type: 'split', tabId: id });
  }

  function pickTab(id, paneId) {
    if (switchingCanvasRef.current) return;
    if (id !== null) return openTab(id, paneId);
    // A chat created from the tab strip still gets a real, reachable root card.
    const center = canvasInsertionPoint();
    const { width, height } = dimensions('chat');
    const x = Math.round(center.x - width / 2);
    let y = Math.round(center.y - height / 2);
    const nearby = visibleNodes.filter(node => !node.parentId && node.x < x + width + 20
      && node.x + node.width + 20 > x).sort((a, b) => a.y - b.y);
    for (const node of nearby) {
      if (node.y < y + height + 20) y = Math.max(y, node.y + node.height + 20);
    }
    setDialog({ kind: 'chat', pos: { x, y }, paneId });
  }

  function locateCard(id) {
    dispatchWorkspace({ type: 'select', tabId: CANVAS_TAB_ID });
    changeMode('select');
    setSelectedId(id);
    setOpenedChatId(null);
    setDetailsOpen(false);
    setEdgeId(null);
    requestAnimationFrame(() => flow.fitView({ nodes: [{ id }], duration: 230, padding: 0.3, maxZoom: 1.15 }));
  }

  function openMarkdown(id, knownDocument = nodesById.get(id)) {
    if (canEditMarkdown(knownDocument)) openTab(id);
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
    else notify(`Файл «${reference}» не найден. Проверь имя или укажи путь внутри рабочей папки.`, true);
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
    setOpenedChatId(null);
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
    const ids = Array.isArray(id) ? id : [id];
    const previous = Array.isArray(id)
      ? Promise.all(ids.map(key => nodeWrites.current.get(key)))
      : nodeWrites.current.get(id) ?? Promise.resolve();
    const write = previous.then(apply);
    const settled = write.catch(() => undefined);
    for (const key of ids) nodeWrites.current.set(key, settled);
    settled.then(() => {
      for (const key of ids) {
        if (nodeWrites.current.get(key) === settled) nodeWrites.current.delete(key);
      }
    });
    return write;
  }

  function changeColor(items, edge, color) {
    if (edge) {
      saveEdges(boardRef.current.edges.map(item => item.id === edge.id ? { ...item, color } : item));
      return;
    }
    const ids = items.map(item => item.id);
    const changed = new Set(ids);
    queueNodeWrite(ids, async () => {
      await api('/nodes/color', 'PATCH', { ids, color });
      setBoard(current => ({
        ...current,
        nodes: current.nodes.map(node => changed.has(node.id) ? { ...node, color } : node),
      }));
    }).catch(error => notify(error.message, true));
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
    let child = bounds;
    while (parentId) {
      child = await queueNodeWrite(parentId, async lastSaved => {
        const parent = lastSaved ?? boardRef.current.nodes.find(node => node.id === parentId);
        if (!parent) return;
        const width = Math.max(parent.width, child.x + child.width + 14);
        const height = Math.max(parent.height, child.y + child.height + 14);
        if (width === parent.width && height === parent.height) return parent;
        const updated = await api('/nodes/' + parent.id, 'PATCH', { width, height });
        mergeNode(updated);
        return updated;
      });
      parentId = child?.parentId;
    }
  }

  async function submitTitle(input) {
    if (dialog?.kind === 'trash') return moveToTrash();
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
      if (dialog.paneId) openTab(item.id, dialog.paneId);
      else open(item.id);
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

  async function moveToTrash() {
    if (savingDialog) return;
    setSavingDialog(true);
    try {
      const { node, folder } = dialog;
      const isFile = dialog.kind === 'remove';
      const root = boardRef.current.root;
      const target = dialog.path.normalize('NFC');
      const affects = file => {
        if (typeof file !== 'string') return false;
        const absolute = (file ? root + '/' + file : root).normalize('NFC');
        return absolute === target || (!isFile && absolute.startsWith(target + '/'));
      };
      const editor = workspaceSwitchRef.current;
      if (isFile) {
        const ids = new Set([node.id, ...editor.drafts().filter(([, draft]) => affects(draft.path)).map(([id]) => id)]);
        await editor.flush(ids);
      } else if (editor.isSaving() || editor.drafts().some(([, draft]) => affects(draft.path))) {
        throw new Error('Сохрани изменения в заметках перед удалением папки.');
      }
      if (!isFile && boardRef.current.nodes.some(item => item.kind === 'chat' && affects(item.workingDirectory ?? item.path)
        && (chatDrafts[item.id]?.trim() || chatFiles[item.id]?.length))) {
        throw new Error('В папке есть неотправленные сообщения. Сохрани их перед удалением.');
      }
      await Promise.all([...nodeWrites.current.values(), edgeWrite.current]);
      if (isFile && node.kind === 'sticky' && hasStickerDraft(node.id)) {
        throw new Error('Сначала сохрани изменения в стикере.');
      }
      const result = isFile ? await api('/nodes/' + node.id + '/file', 'DELETE', { path: node.path })
        : node ? await api('/nodes/' + node.id, 'DELETE', {})
        : await workspaceCatalog({}, '/' + folder.id, 'DELETE');
      folderRevision.current++;
      if (result.workspaces) setWorkspaces(result.workspaces);
      if (result.workspaces && !result.workspaces.some(item => item.id === workspaceId)) {
        editor.allowNavigation();
        window.location.replace('/');
        return;
      }
      if (result.board || target.startsWith(root.normalize('NFC') + '/')) {
        const updated = result.board ?? await api('/board');
        const present = new Set(updated.nodes.map(item => item.id));
        setBoard(updated);
        setSelectedIds(current => current.filter(id => present.has(id)));
        setEdgeId(current => updated.edges.some(edge => edge.id === current) ? current : null);
        setLinkStart(current => present.has(current) ? current : null);
        for (const document of markdownDocuments) {
          if (affects(document.artifactPath ?? document.path)) dispatchWorkspace({ type: 'close', tabId: document.id });
        }
        setLinkedNotes(current => {
          const documents = current.documents.filter(document => !affects(document.path));
          const ids = new Set(documents.map(document => document.id));
          return { ...current, documents, folders: current.folders?.filter(path => !affects(path)),
            edges: current.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)) };
        });
        setFolderChats(current => ({ ...current, chats: current.chats.filter(chat => !affects(chat.folder)) }));
      }
      setDialog(null);
      notify(isFile ? 'Файл перемещён в Корзину' : 'Папка перемещена в Корзину');
      refreshNoteLinks();
      loadFolderChats();
    } catch (error) {
      setDialog(current => current && { ...current, error: error.message });
    } finally {
      setSavingDialog(false);
    }
  }

  function placeAt(event, kind, chatPreset) {
    const point = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    if (kind === 'workspace') return addWorkspaceLink(point);
    const parent = frameAt(point, targets);
    if (kind === 'sticky') addSticker(parent, point);
    else makeDialog(kind, parent, point, chatPreset);
  }

  function saveEdges(edges) {
    boardRef.current = { ...boardRef.current, edges };
    setBoard(current => ({ ...current, edges }));
    const write = edgeWrite.current
      .catch(() => {})
      // A fork queued before this write can add incoming edges while we wait.
      .then(() => api('/edges', 'PUT', { edges: boardRef.current.edges }))
      .catch(async error => {
        notify(error.message, true);
        const saved = edgeWrite.current === write ? await api('/board').catch(() => null) : null;
        if (saved && edgeWrite.current === write) {
          boardRef.current = { ...boardRef.current, edges: saved.edges };
          setBoard(current => ({ ...current, edges: saved.edges }));
        }
        throw error;
      });
    edgeWrite.current = write;
    const clearWrite = () => {
      if (edgeWrite.current === write) edgeWrite.current = Promise.resolve();
    };
    write.then(clearWrite, clearWrite);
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

  function reconnect(previous, connection) {
    const { source, target } = connection;
    const saved = boardRef.current.edges;
    if (!source || !target || source === target || saved.some(edge => edge.id !== previous.id && edge.source === source && edge.target === target)) return;
    saveEdges(saved.map(edge => edge.id === previous.id ? {
      ...edge, source, target, sourceHandle: connection.sourceHandle || 'out', targetHandle: connection.targetHandle || 'in',
    } : edge));
  }

  function clickNode(event, item) {
    if (panning) return;
    const node = board.nodes.find(entry => entry.id === item.id);
    if (!node) return;
    if (placementModes.has(mode)) placeAt(event, mode, activeTool.chatPreset);
    else if (mode === 'link') {
      if (node.kind === 'workspace') return notify('Ссылки на доски служат для перехода между досками.');
      if (!linkStart) setLinkStart(node.id);
      else if (linkStart !== node.id) {
        connect({ source: linkStart, target: node.id });
        changeMode('select');
      }
    } else if (mode === 'select') {
      if ((event.metaKey || event.ctrlKey) && (node.kind === 'chat' || canEditMarkdown(node))) {
        openTab(node.id);
        return;
      }
      setNavigatorOpen(false);
      setEdgeId(null);
      setDetailsOpen(false);
    }
  }

  function openContextMenu(event, ids, { anchor = event.currentTarget, edgeId, picker = false } = {}) {
    if (event.target.closest(nativeContextTargets)) return;
    event.preventDefault();
    event.stopPropagation();
    if (picker && contextMenu?.picker && contextMenu.anchor === anchor) return closeContextMenu();
    const bounds = anchor.getBoundingClientRect();
    const usePointer = !picker && Boolean(event.clientX || event.clientY);
    setContextMenu({
      ids, anchor, edgeId, picker,
      x: usePointer ? event.clientX : bounds.left + Math.min(bounds.width / 2, 24),
      y: picker ? bounds.bottom + 5 : usePointer ? event.clientY : bounds.top + Math.min(bounds.height / 2, 24),
    });
  }

  function nodeContextMenu(event, id, anchor) {
    openContextMenu(event, selection.has(id) ? selectedIds : [id], { anchor });
  }

  function edgeContextMenu(event, edge, anchor) {
    openContextMenu(event, [...new Set([edge.source, edge.target])], { anchor, edgeId: edge.id });
  }

  function canvasContextKey(event) {
    if (!isContextMenuKey(event)) return;
    const anchor = event.target.closest('.react-flow__node[data-id], .react-flow__edge[data-id]');
    if (!anchor) return;
    const { id } = anchor.dataset;
    const edge = anchor.matches('.react-flow__edge') && boardRef.current.edges.find(item => item.id === id);
    if (edge) edgeContextMenu(event, edge, anchor);
    else nodeContextMenu(event, id, anchor);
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
        if (updated.parentId && ('parentId' in changes || 'width' in changes || 'height' in changes)) {
          await fitInside(updated.parentId, updated);
        }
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
    return { origin, frame: node.imported || node.kind === 'workspace' ? null : frameAt(point, targetsRef.current, item.id) };
  }

  function moveSelection(items) {
    dragItem.current = null;
    highlightFrame(null);
    for (const item of items) {
      drawLayout(item.id, { position: item.position, dragging: false });
      saveLayout(item.id, { x: item.position.x, y: item.position.y });
    }
  }

  function dragStop(_, item, items = []) {
    if (items.length > 1 || selectedIds.length > 1) {
      moveSelection(items);
      return;
    }
    dragItem.current = null;
    highlightFrame(null);
    if (!item) return;
    if (boardRef.current.nodes.find(node => node.id === item.id)?.imported) {
      moveSelection([item]);
      return;
    }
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
    if (activeRequests.current.has(id) || boardRef.current.nodes.find(node => node.id === id)?.deferredHistory) return;
    activeRequests.current.add(id);
    let userSaved = false;
    setChatActivity(current => ({ ...current, [id]: [] }));
    setRunning(current => ({ ...current, [id]: { kind: 'chat', text: '', status: 'Подключение к Codex…' } }));
    try {
      await Promise.all([...nodeWrites.current.values(), edgeWrite.current]);
      // Context is read on the server. Don't let a pending autosave send stale text.
      const { nodes: sources } = linkedSources(boardRef.current, id);
      const notes = sources.filter(canEditMarkdown);
      if (notes.length) await workspaceSwitchRef.current.flush(new Set(notes.map(note => note.id)));
      await streamChat(id, { text, files, options: turnOptions(options, catalog.models) }, event => {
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

  // Keep answers only in the pending request, never in persisted chat drafts.
  function editQuestion(id, requestId, questionId, response) {
    updateInteractions(id, 'questions', items => items.map(item => item.id === requestId
      ? { ...item, draft: { ...item.draft, [questionId]: response } } : item));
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

  async function forkChat(id, inTab) {
    if (activeRequests.current.has(id) || switchingCanvasRef.current) return;
    activeRequests.current.add(id);
    setRunning(current => ({ ...current, [id]: { kind: 'fork', status: 'Создаём копию чата…' } }));
    const baseline = boardRef.current.nodes;
    // The server copies the saved sources. Serialize with full edge-list writes
    // so an edit made during the request can't remove the new connections.
    const request = Promise.all([...nodeWrites.current.values(), edgeWrite.current]).then(async () => {
      const { node, edges, frames, source } = await api('/chat/' + id + '/fork', 'POST', {});
      if (source) mergeNode(source);
      mergeSyncedNodes(frames, baseline);
      mergeNode(node);
      if (edges.length) {
        const next = [...boardRef.current.edges, ...edges];
        boardRef.current = { ...boardRef.current, edges: next };
        setBoard(current => ({ ...current, edges: next }));
      }
      return node;
    });
    edgeWrite.current = request.then(() => {}, () => {});
    try {
      const node = await request;
      if (runOptions[id]) changeRunOptions(node.id, { ...runOptions[id] });
      if (inTab) {
        dispatchWorkspace({ type: 'fork', sourceId: id, tabId: node.id });
      } else {
        closeChat();
        setSelectedId(node.id);
        requestAnimationFrame(() => flow.fitView({
          ...boardFitOptions(canvasFoot.current), nodes: [{ id }, { id: node.id }], duration: 230,
        }));
      }
    } catch (error) {
      notify(error.message, true);
    } finally {
      finishRequest(id);
    }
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
    if (workspaceSwitchRef.current.isSaving() || workspaceSwitchRef.current.drafts().some(([id]) => id === node.id)) {
      notify('Сохрани изменения в Markdown, прежде чем вернуть чат в работу.', true);
      return;
    }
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
    if (seeding || visibleNodes.length) return;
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

  const chatActions = useStableActions({
    open, openTab, send, stop, convert, forkChat, editQuestion,
    loadHistory: loadChatHistory,
    decideApproval: (id, requestId, decision) => respondToInteraction(id, 'approvals', 'approval', requestId, { decision }),
    answerQuestion: (id, requestId, answers) => respondToInteraction(id, 'questions', 'questions', requestId, { answers }),
  });
  const cardActions = useStableActions({
    saveSticky: (id, text) => saveStickyContent(id, 'text', text),
    openStickerPalette: (event, id) => openContextMenu(event, [id], { picker: true }),
    saveStickyTitle: (id, title) => saveStickyField(id, 'title', title),
    openMarkdown, openNote, openFolder: openNestedFolder,
    openWorkspaceLink, removeWorkspaceLink, reveal,
    resizeChat: id => setLargeChatId(current => current === id ? null : id),
    close: closeChat,
    showDetails: () => setDetailsOpen(value => !value),
    resize, resizeEnd,
  });
  const inspectorActions = useStableActions({
    ...removalActions,
    onRemove: node => requestRemoval([node], node.hidden),
    closeNavigator: () => setNavigatorOpen(false),
    close: detailsOpen ? () => setDetailsOpen(false) : closeChat,
    open: id => {
      const item = nodesById.get(id);
      if (item?.kind === 'workspace') openWorkspaceLink(item);
      else if (item?.kind === 'chat') openTab(id);
      else if (showGraph) openFromGraph(id);
      else open(id, true);
    },
    onOpenMarkdown: openMarkdown,
    onOpenFolder: openNestedFolder,
    onContextMenu: (event, id) => openContextMenu(event, [id]),
    create: (kind, parent) => kind === 'sticky' ? addSticker(parent) : makeDialog(kind, parent),
    reveal, rename: node => setDialog({
      kind: node.kind, node, parent: board.nodes.find(item => item.id === node.parentId),
    }),
    reopen, openChat: openFolderChat, refresh: refreshFolderContents, openFromGraph,
  });
  const folder = useMemo(() => ({
    notes: linkedNotes, history: folderChats, openChat: inspectorActions.openChat, refresh: inspectorActions.refresh,
  }), [linkedNotes, folderChats, inspectorActions]);

  const flowActions = useStableActions({
    onNodesChange: changes => {
      const selection = changes.filter(change => change.type === 'select');
      if (selection.length && !panning) {
        if (selection.some(change => change.selected)) setEdgeId(null);
        setSelectedIds(current => {
          const next = new Set(current);
          for (const change of selection) {
            if (change.selected) next.add(change.id);
            else next.delete(change.id);
          }
          return [...next];
        });
      }
      for (const change of changes) {
        if (change.type === 'position' && change.position && change.dragging) {
          drawLayout(change.id, { position: change.position, dragging: true });
        }
      }
    },
    onPaneClick: event => {
      if (panning) return;
      if (placementModes.has(mode)) placeAt(event, mode, activeTool.chatPreset);
      else { closeChat(); setEdgeId(null); }
    },
    onDoubleClick: event => {
      if (mode === 'select' && !panning && event.target.classList.contains('react-flow__pane')) placeAt(event, 'chat');
    },
    onNodeClick: clickNode,
    onNodeContextMenu: (event, item) => nodeContextMenu(event, item.id),
    onSelectionContextMenu: (event, items) => openContextMenu(event, items.map(item => item.id)),
    onNodeDoubleClick: (event, item) => {
      if (mode !== 'select' || panning) return;
      if (canEditMarkdown(item.data.node)) openMarkdown(item.id);
      else if (item.type === 'chat') open(item.id);
      else if (item.type === 'workspace') openWorkspaceLink(item.data.node);
      else if (item.type === 'folder') openNestedFolder(item.data.node.path);
      else if (item.type === 'file') reveal(item.id);
      else if (item.type === 'frame') {
        if (event.target.closest('.frame-heading')) openNestedFolder(item.data.node.path);
        else placeAt(event, 'chat');
      }
    },
    onNodeDrag: (_, item, items = []) => {
      dragItem.current = items.length > 1 || selectedIds.length > 1 ? null : item;
      scheduleLayoutFrame();
    },
    onNodeDragStop: dragStop,
    onEdgeClick: (event, edge) => {
      if (panning || mode !== 'select') return;
      edgePoint.current = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
      setEdgeId(edge.id);
      setSelectedId(null);
    },
    onEdgeContextMenu: edgeContextMenu,
    onConnect: connect,
    onReconnect: reconnect,
    isValidConnection: ({ source, target }) => Boolean(source && target && source !== target),
    onPaneContextMenu: event => event.preventDefault(),
  });

  const stickerPickerId = contextMenu?.picker ? contextMenu.ids[0] : null;
  const previewsReady = !canvasFitPending && canvasVisible && !showGraph;
  const graphNodes = useMemo(() => rankedNodes.map(node => {
    const expanded = inlineId === node.id;
    const tint = canvasTint(node.color);
    const width = expanded ? editorWidth : node.width;
    const height = expanded ? editorHeight : node.archived && node.artifactPath ? Math.max(node.height, 220) : node.height;
    return {
      id: node.id,
      type: node.kind,
      position: { x: node.x, y: node.y },
      parentId: node.parentId || undefined,
      selected: selection.has(node.id),
      deletable: false,
      draggable: mode === 'select' && !panning,
      dragHandle: node.kind === 'frame' ? '.frame-heading' : mediaKinds.has(node.kind)
        ? '.media-node-heading' : expanded ? '.chat-card-heading' : undefined,
      zIndex: node.kind === 'frame' ? Math.min(node.depth, 9) : expanded ? 26 : 20,
      className: tint ? 'canvas-colored' : undefined,
      style: { width, height, '--node-tint': tint },
      data: {
        node,
        childCount: childCounts.get(node.id) ?? 0,
        ...cardActions,
        ...(node.kind === 'chat' && { ...chatActions, contextSources: contextByChat.get(node.id) }),
        stickerPaletteOpen: stickerPickerId === node.id,
        workspaces,
        markdownRevision: markdownRevisions[node.id] ?? 0,
        overviewHeading: overviewHeadings.get(node.id),
        previewsReady,
        focusSticker: node.id === newSticker && node.id === selectedId,
        target: node.id === targetId,
        linkStart: linkStart === node.id,
        placing: mode !== 'select' || panning || selection.size > 1,
        expanded,
        narrow: editorWidth < 390,
        large: expanded && largeEditor,
      },
    };
  }), [rankedNodes, inlineId, editorWidth, editorHeight, selection, mode, panning, childCounts,
    cardActions, chatActions, contextByChat, stickerPickerId, workspaces, markdownRevisions, overviewHeadings,
    previewsReady, newSticker, selectedId, targetId, linkStart, largeEditor]);

  const graphEdges = useMemo(() => board.edges.map(edge => {
    const isContext = contextByChat.get(edge.target)?.some(source => source.id === edge.source);
    const tint = canvasStroke(edge.color);
    const stroke = tint ?? (isContext || edge.id === edgeId ? 'var(--accent)' : 'var(--canvas-edge)');
    return {
      ...edgeOptions, ...edge,
      selected: edge.id === edgeId,
      style: { stroke, strokeWidth: edge.id === edgeId ? 3 : isContext || tint ? 2 : 1.8 },
      markerEnd: { ...edgeOptions.markerEnd, color: stroke },
      ...(isContext || (tint && edge.label) ? {
        label: isContext ? [edge.label, 'Контекст'].filter(Boolean).join(' · ') : edge.label,
        labelStyle: { fontSize: 11, fill: tint ? `color-mix(in srgb, ${tint} 50%, var(--ink))` : 'var(--accent-text)' },
        labelBgStyle: { fill: 'var(--panel)' },
        labelBgPadding: [6, 4], labelBgBorderRadius: 4,
      } : {}),
    };
  }), [board.edges, contextByChat, edgeId]);

  // A new board object also clears draft geometry after a rejected or empty save.
  // Board renders update node content. Pointer gestures update only the canvas store.
  useLayoutEffect(() => {
    const { nodeLookup, setNodes } = flowStore.getState();
    setNodes(graphNodes.map(node => withDraftGeometry({
      ...node,
      measured: nodeLookup.get(node.id)?.measured,
    }, layoutDrafts.current.get(node.id))));
  }, [flowStore, graphNodes, board]);

  const canvasFooter = (
    <div ref={canvasFoot} className={`canvas-foot${edgeId ? ' canvas-foot-edge' : ''}`}>
      <span className="canvas-status" title={folderChats.error}><span />{folderChats.status === 'loading' ? 'Ищем чаты…' : folderChats.status === 'error' ? 'Чаты не загружены' : 'Локальная папка'}</span>
      <nav className="tool-dock" aria-label="Инструменты канваса">
        {tools.map(({ id, Icon, key, label, chatPreset }) => {
          const name = chatPreset ? 'Чат ' + label : label;
          return (
            <button type="button" key={id} title={key ? `${name} (${key})` : name} aria-label={name}
              aria-keyshortcuts={key} aria-pressed={id === 'markdown' ? undefined : toolId === id}
              data-chat-preset={chatPreset} disabled={seeding}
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
        <ZoomControls graph={showGraph} canvasFoot={canvasFoot} navigation={navigation} changeNavigation={setNavigation}
          minimap={minimap} toggleMinimap={() => setMinimap(value => !value)} />
      </div>
    </div>
  );

  const canvasView = (
    <main className="work-area">
      <Inspector key={board.root} board={board} title={boardTitle} node={inspectorNode} run={running[selectedId]}
        visible={inspectorVisible} {...inspectorActions} folder={folder} />
      <section ref={canvas} className={`canvas-panel mode-${mode}${panning ? ' canvas-panning' : ''}${inlineId && compactCanvas ? ' canvas-writing' : ''}`}
        aria-label="Канвас" data-ready="true" onKeyDownCapture={canvasContextKey}
        onPointerMove={event => {
          canvasPointer.current = event.target.closest('.board-flow') ? { x: event.clientX, y: event.clientY } : null;
        }}
        onPointerLeave={() => { canvasPointer.current = null; }}
        onDragOver={event => {
          if (!dialog && Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
        }}
        onDrop={event => {
          if (dialog || !event.dataTransfer.files.length) return;
          event.preventDefault();
          const files = Array.from(event.dataTransfer.files).filter(canvasFileKind);
          if (files.length) addFiles(files, showGraph ? canvasInsertionPoint()
            : flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
        }}>
        <ThemeScene theme={appearance.theme.id} paused={appearance.paused || appearance.reduced}
          visible={canvasVisible && !showGraph} footer={canvasFoot} />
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
          <ReactFlow className="board-flow" aria-hidden={showGraph || undefined} inert={showGraph || undefined}
            colorMode="dark" edges={graphEdges} nodeTypes={nodeTypes} defaultEdgeOptions={edgeOptions}
            minZoom={0.05} maxZoom={2.25} panOnDrag={panning ? true : [1, 2]}
            selectionOnDrag={mode === 'select' && !panning} selectionMode={SelectionMode.Full}
            selectionKeyCode={null} multiSelectionKeyCode="Shift" panActivationKeyCode={null}
            elementsSelectable={mode === 'select' && !panning} nodesConnectable={!panning && (mode === 'select' || mode === 'link')}
            panOnScroll={navigation === 'trackpad'} zoomOnScroll={navigation === 'mouse'} zoomOnPinch={true}
            zoomActivationKeyCode={['Meta', 'Control']}
            zoomOnDoubleClick={false} selectNodesOnDrag={true} elevateNodesOnSelect={false}
            deleteKeyCode={null} proOptions={{ hideAttribution: true }}
            {...flowActions}>
            <Background gap={24} size={1.2} color="var(--canvas-grid)" />
            {minimap && <MiniMap position="top-right" pannable zoomable style={{ width: 174, height: 116 }}
              nodeColor={node => canvasStroke(node.data.node.color) ?? 'var(--line-active)'}
              maskColor="color-mix(in srgb, var(--canvas) 80%, transparent)" nodeStrokeWidth={2} nodeBorderRadius={5} ariaLabel="Мини-карта доски" />}
          </ReactFlow>

        {mode === 'select' && !panning && !contextMenu && colorItems.length > 0 && (
          <SelectionColors key={edgeId ?? selectedIds.join(',')} items={colorItems} edgePoint={selectedEdge && edgePoint.current}
            onRemove={!selectedEdge && colorItems.every(canHideCard) ? () => requestRemoval(colorItems) : null}
            minimap={minimap} footer={canvasFoot}
            onChange={color => changeColor(colorItems, selectedEdge, color)} />
        )}

        {!visibleNodes.length && mode === 'select' && (
          <div className="canvas-empty">
            <div className="empty-emblem">
              <div className="empty-outline"><Folder size={26} strokeWidth={1.6} /></div>
              <span><MessageSquare size={18} strokeWidth={1.8} /></span>
            </div>
            <h1>{workspaceTitle}</h1>
            <p>{board.nodes.length ? 'Карточки скрыты. Вернуть их можно через «Содержимое папки».'
              : folderChats.status === 'loading' ? 'Ищем чаты Codex в этой папке…' : 'Создай чат, заметку или вложенную папку, чтобы начать работу.'}</p>
            <div>
              <button className="button primary" type="button" onClick={() => setNavigatorOpen(true)}><FolderOpen size={17} /> Содержимое папки</button>
              <button className="button outline" type="button" disabled={seeding} onClick={() => changeMode('frame')}><Plus size={17} /> Создать папку</button>
              {linkedNotes.status === 'ready' && folderChats.status === 'ready'
                && !linkedNotes.documents.length && !linkedNotes.folders?.length && !folderChats.chats.length && (
                <button className="button outline" type="button" disabled={seeding} onClick={seed}>{seeding ? 'Создаём…' : 'Создать пример'} <ArrowUpRight size={15} /></button>
              )}
            </div>
          </div>
        )}

        {toolHints[mode] && (
          <div className="placement-hint">
            {mode === 'link' && linkStart ? 'Выбери карточку, в которую идёт связь' : toolHints[mode]} <kbd>Esc</kbd>
          </div>
        )}
        {showGraph ? (
          <ReactFlowProvider>
            <GraphView boardKey={board.root} nodes={noteGraph.nodes} edges={noteGraph.edges} onOpen={inspectorActions.openFromGraph} />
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
            onSwitch={selectFolder} onCreate={createFolder} onCloseFolder={() => selectFolder(null)}
            onAddWorkspaceLink={() => addWorkspaceLink()}
            onOpenFolder={openFolder}
            onTrashFolder={folder => setDialog({ kind: 'trash', folder, title: folder.title, path: folder.root })}
            listError={workspaceListError} onRetry={loadWorkspaces} />
        </div>
        <ThemeSwitcher {...appearance} />
        <div className="header-actions">
          <button type="button" className="button outline header-folder" onClick={() => reveal()}
            aria-label="Открыть в Finder" title="Открыть в Finder"><FolderOpen size={16} /> <span>Открыть в Finder</span></button>
          <a className="button outline header-export" href={workspaceAPIPath('/canvas')} download
            aria-label="Экспорт .canvas" title="Экспорт .canvas"><ArrowDownToLine size={15} /> <span>Экспорт .canvas</span></a>
        </div>
      </header>

      <MarkdownEditor documents={markdownDocuments} activeIds={activeMarkdownIds}
        focusedId={canvasFocused ? null : focusedTab} noteLinks={noteLinks}
        backlinksById={backlinksById} backlinksStatus={linkedNotes.status} onOpenBacklink={openMarkdown}
        savedDrafts={savedWorkspace?.markdown} workspaceSwitchRef={workspaceSwitchRef}
        onClose={tabId => dispatchWorkspace({ type: 'close', tabId })}
        onSaved={onMarkdownSaved}>
        {editor => (
          <ChatRunsContext.Provider value={chatRuns}>
            <ChatDraftsContext.Provider value={draftContext}>
              <WorkspacePanes workspace={workspace} dispatch={dispatchWorkspace} title={workspaceTitle}
                editor={editor} items={tabItems} running={running} canvas={canvasView} onPick={pickTab}
                disabled={switchingCanvas}
                renderChat={id => <ChatTab key={id} data={{ ...chatActions, node: nodesById.get(id), contextSources: contextByChat.get(id) }} focused={focusedTab === id}
                  onLocate={id => {
                    const node = nodesById.get(id);
                    if (node.hidden) changeVisibility([node], false);
                    else locateCard(id);
                  }} scrollPositions={chatScrollPositions.current} />} />
            </ChatDraftsContext.Provider>
          </ChatRunsContext.Provider>
        )}
      </MarkdownEditor>

      {contextNodes?.length > 0 && (!contextMenu.edgeId || contextEdge) && (
        <CanvasContextMenu menu={contextMenu} nodes={contextNodes} reveal={reveal} openFolder={openNestedFolder}
          edge={contextEdge} onColor={color => changeColor(contextNodes, contextEdge, color)}
          openTab={openTab} openBesideCanvas={openBesideCanvas} reopen={reopen}
          openWorkspaceLink={openWorkspaceLink} copyWorkspaceLink={copyWorkspaceLink} removeWorkspaceLink={removeWorkspaceLink}
          {...removalActions} trashFolder={node => requestRemoval([node])}
          close={closeContextMenu} />
      )}
      {toast && (
        <div className={`toast${toast.error ? ' toast-error' : ''}`} role={toast.error ? 'alert' : 'status'}>
          {!toast.error && <Check size={17} />}<span>{toast.message}</span>
          <button className="icon-btn" type="button" aria-label="Закрыть уведомление" onClick={() => setToast(null)}><X size={15} /></button>
        </div>
      )}
      {dialog?.kind === 'remove'
        ? <RemoveCardsDialog dialog={dialog} pending={savingDialog} edges={board.edges}
          choose={trash => setDialog(current => ({ ...current, error: '', trash }))}
          submit={() => dialog.trash ? moveToTrash() : saveVisibility(dialog.items, true)}
          close={() => setDialog(null)} />
        : dialog?.kind === 'workspace'
        ? <WorkspaceLinkDialog dialog={dialog} workspaces={workspaces} pending={savingDialog}
          submit={submitWorkspaceLink} close={() => setDialog(null)} />
        : dialog && <NameDialog dialog={dialog} pending={savingDialog} submit={submitTitle} close={() => setDialog(null)} />}
    </div>
  );
}
