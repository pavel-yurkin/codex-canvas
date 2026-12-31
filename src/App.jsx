import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Background, ConnectionMode, MarkerType, MiniMap, ReactFlow, ReactFlowProvider, SelectionMode, useReactFlow, useStore, useStoreApi } from '@xyflow/react';
import { ArrowDownToLine, ArrowUpRight, Check, File as FileIcon, FileText, Folder, FolderOpen, Globe,
  Hand, Image, LayoutDashboard, Link2, Map as MapIcon, Maximize, MessageSquare, Minus, Mouse, MousePointer2, Network, PanelLeft, Pencil, Pin, Plus, StickyNote, Table2, Touchpad, X } from 'lucide-react';
import { api, absolutePosition, byDepth, canRenameMarkdownFile, canvasFileKind, dimensions, frameAt, frameTargets,
  importCanvasFile, nextMarkdownName, placeAtRoot, placeInFrame, steerChat, streamChat } from './board.js';
import { boardConnection, changedSources, chatReference, handleSide, linkedFile } from './connections.js';
import { isSpreadsheet, spreadsheetSize } from './spreadsheets.js';
import { checkSheets, flushSheets, refreshOpenSheets } from './spreadsheet-store.js';
import { isPresentation, presentationFormats, presentationSize } from './presentations.js';
import { PresentationTab, PresentationViewer } from './Presentation.jsx';
import ConnectionPreview from './ConnectionPreview.jsx';
import DrawingLayer from './DrawingLayer.jsx';
import { nodeTypes } from './CanvasNodes.jsx';
import { CanvasTitleZoom } from './CanvasTitles.jsx';
import { hasStickerDraft } from './MediaNodes.jsx';
import { CanvasMarkdownEditorContext } from './canvas-markdown-editor.js';
import ChatTab, { ChatDraftsContext, ChatRunsContext } from './ChatPanel.jsx';
import { useModelCatalog } from './RunOptions.jsx';
import { turnOptions } from './chat-run-options.js';
import { linkedSources, maxSources } from './chat-sources.js';
import CanvasContextMenu, { isContextMenuKey } from './CanvasContextMenu.jsx';
import RemoveCardsDialog from './RemoveCardsDialog.jsx';
import { canDeleteCard, canHideCard, isRemovalKey, planCardRemoval, removalPaths, removalRequest } from './canvas-removal.js';
import { fileManager, isWindows, recycleBin } from './platform.js';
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
import { usePinnedItem } from './PinnedItem.jsx';
import { createNoteLinkIndex } from './note-links.js';
import { chatPresets } from './chat-presets.js';
import { ChatShortcuts, ChatShortcutSettings } from './ChatShortcuts.jsx';
import { readChatShortcuts, saveChatShortcuts, shortcutChat, shortcutTitle } from './chat-shortcuts.js';
import { readCanvasFolderTrail, rememberWorkspace, saveCanvasFolderTrail, workspaceLocateId,
  workspaceAPIPath, workspaceCatalog, workspaceId, workspaceNavigationURL, workspacePageURL } from './workspace-api.js';
import { setFolderHidden, workspaceMenu } from './workspace-menu.js';
import { saveWorkspaceSession, useChatSession } from './workspace-session.js';
import { readCanvasSession, saveCanvasSession } from './canvas-session.js';
import { useViewportSession } from './viewport-session.js';
import { CANVAS_TAB_ID, restoreWorkspace, updateWorkspace } from './workspace-tabs.js';
import { maxWebLinkLength, siteAddress, webLink } from './web-links.js';
import useWriterLocks from './useWriterLocks.js';

const SpreadsheetDialog = lazy(() => import('./SpreadsheetDialog.jsx'));
const SpreadsheetTab = lazy(() => import('./SpreadsheetTab.jsx'));
const isDocument = node => isSpreadsheet(node) || isPresentation(node);

const tools = [
  { id: 'select', label: 'Курсор', key: 'V', Icon: MousePointer2 },
  { id: 'hand', label: 'Рука', key: 'H', Icon: Hand },
  { id: 'draw', label: 'Рисовать', key: 'P', Icon: Pencil },
  { id: 'markdown', label: 'Markdown', key: '5', Icon: FileText, title: 'Создать заметку Markdown (5) · Shift + клик для импорта' },
  { id: 'frame', label: 'Папка', key: '6', Icon: Folder },
  { id: 'workspace', label: 'Доска', Icon: LayoutDashboard },
  { id: 'web-link', label: 'Ссылка', Icon: Globe, title: 'Добавить веб-ссылку' },
  { id: 'sticky', label: 'Стикер', key: 'N', Icon: StickyNote },
  { id: 'spreadsheet', label: 'Таблица', key: 'T', Icon: Table2, title: 'Создать или импортировать XLSX (T)' },
  { id: 'link', label: 'Связь', key: 'C', Icon: Link2 },
  { id: 'pin', label: 'Закрепить', key: 'F', Icon: Pin },
  { id: 'graph', label: 'Граф', key: 'G', Icon: Network },
];

const toolHints = {
  frame: 'Нажми на канвас или внутри нужной папки',
  chat: 'Нажми на канвас или внутри нужной папки',
  sticky: 'Нажми, чтобы поставить стикер',
  markdown: 'Выбери место на канвасе и введи имя файла',
  workspace: 'Нажми, где оставить ссылку на новую или существующую доску',
  link: 'Выбери первую карточку или потяни за точку на её краю',
  pin: 'Кликни по карточке, чтобы закрепить или открепить её',
};

const placementModes = new Set(['frame', 'chat', 'sticky', 'workspace', 'markdown']);
const mediaKinds = new Set(['sticky', 'markdown', 'image', 'folder', 'file', 'workspace', 'link']);
const icons = { frame: Folder, folder: Folder, file: FileIcon, chat: MessageSquare, sticky: StickyNote, markdown: FileText, image: Image, link: Globe };
const workspaceSuffix = workspaceId === 'default' ? '' : ':' + workspaceId;
const draftStorageKey = 'codex-canvas-chat-drafts' + workspaceSuffix;
const optionsStorageKey = 'codex-canvas-run-options' + workspaceSuffix;
const tabsStorageKey = 'codex-canvas-tabs' + workspaceSuffix;
const tabOrder = new Intl.Collator('ru', { numeric: true });
const canvasEditors = '.canvas-sheet-editor, .canvas-markdown-editor';
const nativeContextTargets = `a, input, textarea, select, [contenteditable="true"], ${canvasEditors}`;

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

function ZoomControls({ graph, drawingRef, canvasFoot, navigation, changeNavigation, minimap, toggleMinimap }) {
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
        onClick={() => (!graph && drawingRef.current?.fit()) || fitView({ ...(graph ? GRAPH_FIT_OPTIONS : boardFitOptions(canvasFoot.current)), duration: 260 })}><Maximize size={15} /></button>
    </div>
  );
}

function NameDialog({ dialog, pending, submit, close }) {
  const inputRef = useRef(null);
  const cancelRef = useRef(null);
  const deleting = dialog.kind === 'trash';
  const labeling = dialog.kind === 'edge';
  const newChat = dialog.kind === 'chat' && !dialog.node;
  const newLink = dialog.kind === 'link' && !dialog.node;
  const newMarkdown = dialog.kind === 'markdown' && !dialog.node;
  const fileRename = canRenameMarkdownFile(dialog.node);
  const title = labeling ? 'Подпись связи' : newLink ? 'Новая ссылка' : newMarkdown ? 'Новая заметка'
    : dialog.kind === 'frame' ? 'Новая папка' : 'Новый чат';
  const renameTitle = fileRename ? 'Переименовать файл' : dialog.kind === 'chat' ? 'Переименовать чат'
    : dialog.kind === 'link' ? 'Переименовать ссылку' : 'Переименовать';
  const Icon = labeling ? Link2 : deleting ? Folder : icons[dialog.kind];
  const [presetId, setPresetId] = useState('');
  useEffect(() => {
    (inputRef.current ?? cancelRef.current)?.focus();
    inputRef.current?.select();
  }, []);
  return (
    <div className="modal-backdrop" onMouseDown={event => {
      if (event.target === event.currentTarget && !pending) close();
    }}>
      <form className="name-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title"
        onSubmit={event => { event.preventDefault(); submit(inputRef.current?.value, presetId || undefined); }}>
        <div className="dialog-head">
          <span className="dialog-icon"><Icon size={20} /></span>
          <button type="button" title="Закрыть" aria-label="Закрыть окно" className="icon-btn" onClick={close} disabled={pending}><X size={18} /></button>
        </div>
        <h2 id="dialog-title">{deleting ? 'Удалить папку «' + dialog.title + '»?'
          : dialog.node ? renameTitle : title}</h2>
        {deleting ? <>
          <p><FolderOpen size={15} />{dialog.path}</p>
          <p>Папка и всё её содержимое переместятся в {recycleBin}.</p>
        </> : labeling ? <>
          <p>{dialog.from} → {dialog.to}</p>
          <label htmlFor="item-name">Текст на стрелке</label>
          <input id="item-name" ref={inputRef} maxLength={80}
            defaultValue={dialog.edge.label ?? ''} placeholder="Оставь пустым, чтобы убрать подпись" />
        </> : newLink ? <>
          <label htmlFor="item-name">URL страницы</label>
          <input id="item-name" ref={inputRef} type="url" maxLength={maxWebLinkLength} placeholder="https://example.com" required />
        </> : <>
          <p><FolderOpen size={15} />{dialog.parent?.path || 'Корень папки'}</p>
          <label htmlFor="item-name">{fileRename || newMarkdown ? 'Имя файла' : 'Название'}</label>
          <input id="item-name" ref={inputRef} required={!newChat} maxLength={fileRename || newMarkdown ? 109 : 100}
            defaultValue={fileRename ? dialog.node.path.split('/').at(-1) : dialog.node?.title ?? dialog.suggestion ?? ''}
            placeholder={newChat ? 'Автоматически по первому сообщению' : dialog.kind === 'frame' ? 'Например, Дизайн' : undefined} />
          {newChat && <>
            <label htmlFor="chat-preset" className="preset-label">Настройки Codex</label>
            <select id="chat-preset" value={presetId} onChange={event => setPresetId(event.target.value)}>
              <option value="">По умолчанию</option>
              {chatPresets.map(item => <option key={item.id} value={item.id}>{shortcutTitle(item)}</option>)}
            </select>
            {dialog.sources && <p className="new-chat-sources"><Link2 size={14} />Контекст · {dialog.sources.map(item => item.title).join(', ')}</p>}
          </>}
        </>}
        {dialog.error && <div className="dialog-error" role="alert">{dialog.error}</div>}
        <div className="dialog-actions">
          <button type="button" ref={cancelRef} className="button outline" onClick={close} disabled={pending}>Отмена</button>
          <button type="submit" className={deleting ? 'button danger' : 'button primary'} disabled={pending}>{deleting
            ? pending ? 'Перемещаем…' : 'В Корзину'
            : pending ? 'Сохранение…' : newLink ? 'Добавить ссылку' : dialog.node || labeling ? 'Сохранить' : 'Создать'}</button>
        </div>
      </form>
    </div>
  );
}

export default function App(props) {
  return <ReactFlowProvider><WorkspaceApp {...props} /></ReactFlowProvider>;
}

function WorkspaceApp({ initialBoard, initialWorkspaces, savedWorkspace, writerStatus }) {
  const appearance = useAppearance(workspaceId);
  const { pins, togglePin, locateSource } = usePinnedItem();
  const floatingNodeIds = useMemo(() => new Set(pins.filter(pin => pin.workspaceId === workspaceId).map(pin => pin.nodeId)), [pins]);
  const [locateOnLoad] = useState(() => workspaceLocateId(location.search));
  const flow = useReactFlow();
  const flowStore = useStoreApi();
  const [board, setBoard] = useState(initialBoard);
  const viewport = useViewportSession('orbiwise-viewport:' + workspaceId);
  const [previous] = useState(() => readCanvasSession(workspaceId, initialBoard.nodes));
  const [selectedIds, setSelectedIds] = useState(previous.selectedIds);
  const [paneFrameId, setPaneFrameId] = useState(null);
  const selection = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedId = selectedIds.length === 1 ? selectedIds[0] : null;
  const [openedChatId, setOpenedChatId] = useState(previous.openedChatId);
  function setSelectedId(id, fromPane = false) {
    setPaneFrameId(fromPane ? id : null);
    setSelectedIds(current => {
      const next = typeof id === 'function' ? id(current.length === 1 ? current[0] : null) : id;
      return next ? [next] : [];
    });
  }
  const [largeChatId, setLargeChatId] = useState(previous.largeChatId);
  const [edgeId, setEdgeId] = useState(null);
  const edgePoint = useRef(null);
  const [mode, setMode] = useState(previous.toolId);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [navigation, setNavigation] = useState(readNavigationMode);
  const [minimap, setMinimap] = useState(previous.minimap);
  const panning = mode === 'hand' || spaceHeld;
  const [workspace, dispatchWorkspace] = useReducer(updateWorkspace, savedWorkspace?.tabs, tabs => {
    const restored = readWorkspace(tabs);
    const chat = chatReference(location.search);
    if (!chat || !initialBoard.nodes.some(node => node.kind === 'chat' && node.id === chat.id)) return restored;
    return updateWorkspace(restored, { type: 'open', tabId: chat.id });
  });
  useEffect(() => {
    // Consume a direct chat URL once so a later reload restores the user's latest tab.
    if (chatReference(location.search)) history.replaceState(null, '', workspaceNavigationURL(workspaceId));
  }, []);
  const chatScrollPositions = useRef(new Map());
  const [workspaces, setWorkspaces] = useState(initialWorkspaces);
  const [workspaceListError, setWorkspaceListError] = useState('');
  const [switchingCanvas, setSwitchingCanvas] = useState(false);
  const switchingCanvasRef = useRef(false);
  const workspaceSwitchRef = useRef(null);
  const [markdownRevisions, setMarkdownRevisions] = useState({});
  const [spreadsheetRevisions, setSpreadsheetRevisions] = useState({});
  const [linkedNotes, setLinkedNotes] = useState({ documents: [], edges: [], status: 'loading' });
  const linkRequest = useRef(0);
  const [linkStart, setLinkStart] = useState(null);
  const [detailsOpen, setDetailsOpen] = useState(previous.detailsOpen);
  const [navigatorOpen, setNavigatorOpen] = useState(previous.navigatorOpen);
  const [dialog, setDialog] = useState(null);
  const [spreadsheetEdit, setSpreadsheetEdit] = useState(null);
  const [canvasMarkdownId, setCanvasMarkdownId] = useState(null);
  const [presentationId, setPresentationId] = useState(() => chatReference(location.search) ? null : previous.presentationId);
  const [presentationRevision, refreshPresentations] = useReducer(value => value + 1, 0);
  const closePresentation = useCallback(() => setPresentationId(null), []);
  const [contextMenu, setContextMenu] = useState(null);
  const closeContextMenu = useCallback(() => setContextMenu(null), []);
  const [savingDialog, setSavingDialog] = useState(false);
  const [chatDrafts, setChatDrafts] = useState(() => savedWorkspace?.chatDrafts ?? readChatState(draftStorageKey));
  const [chatFiles, setChatFiles] = useState(() => savedWorkspace?.chatFiles ?? {});
  const [runOptions, setRunOptions] = useState(() => savedWorkspace?.runOptions ?? readChatState(optionsStorageKey));
  const [chatQueues, setChatQueues] = useState(() => Object.fromEntries(
    Object.entries(savedWorkspace?.chatQueues ?? {}).filter(([, items]) => items.length).map(([id, [first, ...rest]]) => [id, [
      { ...first, status: 'failed', error: first.status === 'sending'
        ? 'Проверь, появилось ли сообщение в переписке, прежде чем отправлять его снова.'
        : first.error || 'Очередь восстановлена. Нажми «Повторить отправку», чтобы продолжить.' },
      ...rest,
    ]]),
  ));
  const chatQueuesRef = useRef(chatQueues);
  const composer = useRef(null);
  composer.current = { drafts: chatDrafts, files: chatFiles };
  useChatSession(workspaceId, { chatDrafts, chatFiles, runOptions, chatQueues });
  const hasChats = useMemo(() => board.nodes.some(node => node.kind === 'chat' && !node.archived), [board.nodes]);
  const [chatSlots, setChatSlots] = useState(() => readChatShortcuts(workspaceId, initialBoard.nodes));
  const [placementSlot, setPlacementSlot] = useState(null);
  const [launchingSlot, setLaunchingSlot] = useState(null);
  const catalog = useModelCatalog(hasChats || dialog?.kind === 'shortcuts');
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
  const { writerLocked, markWriterLocked, dismissWriterWarning } = useWriterLocks(board.nodes, writerStatus);
  const chatRuns = useMemo(() => ({ running, chatActivity, chatHistoryStatus, chatQueues, writerLocked, dismissWriterWarning }),
    [running, chatActivity, chatHistoryStatus, chatQueues, writerLocked, dismissWriterWarning]);
  const historyRequests = useRef(new Map());
  const [toast, setToast] = useState(null);
  const [seeding, setSeeding] = useState(false);
  const [newSticker, setNewSticker] = useState(null);
  // The folder tree and editor tabs retain intentionally hidden cards.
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
  const [folderTrail] = useState(() => readCanvasFolderTrail(workspaceId));
  const previousFolderIndex = folderTrail.findLastIndex(id => id !== workspaceId && workspaces.some(item => item.id === id));
  const previousFolder = workspaces.find(item => item.id === folderTrail[previousFolderIndex]);
  const parentFolder = useMemo(() => workspaceMenu(workspaces, workspaceId, new Set()).parent, [workspaces]);
  const backFolder = previousFolder ?? parentFolder;
  const backLabel = previousFolder ? `Назад: ${previousFolder.title}`
    : parentFolder && `К родительской доске «${parentFolder.title}»`;
  const workspaceTitle = currentWorkspace?.title
    ?? board.root.split(/[\\/]/).filter(Boolean).at(-1) ?? 'Рабочая папка';
  const boardTitle = showGraph ? 'Граф связей' : workspaceTitle;
  const inspectorNode = showGraph || navigatorOpen ? null : selected;
  const inspectorVisible = navigatorOpen || Boolean(inspectorNode && (detailsOpen ||
    (inspectorNode.kind === 'frame' && inspectorNode.id !== paneFrameId)));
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
  const canvasNodeIds = useMemo(() => new Set(board.nodes.map(node => node.id)), [board.nodes]);
  const noteGraph = useMemo(() => showGraph
    ? graphWithNotes(visibleNodes, board.edges, linkDocuments.filter(note => !nodesById.get(note.id)?.hidden), linkedNotes.edges)
    : null, [showGraph, visibleNodes, board.edges, linkDocuments, linkedNotes.edges, nodesById]);
  const noteLocations = useMemo(() => JSON.stringify(board.nodes.filter(node => node.kind === 'frame' || canEditMarkdown(node))
    .map(node => [node.id, node.title, node.path, node.artifactPath, node.parentId])), [board.nodes]);
  const activeTabs = workspace.panes.map(pane => pane.activeId);
  const focusedTab = workspace.panes.find(pane => pane.id === workspace.focusedPane)?.activeId;
  const canvasVisible = activeTabs.includes(CANVAS_TAB_ID);
  const canvasFocused = focusedTab === CANVAS_TAB_ID;
  const canvasMarkdownNode = nodesById.get(canvasMarkdownId);
  const canvasMarkdown = canvasVisible && (mode === 'select' || mode === 'hand')
    && canvasMarkdownNode?.kind === 'markdown' && !canvasMarkdownNode.hidden ? canvasMarkdownNode : null;
  const canvasSpreadsheetId = spreadsheetEdit?.id;
  const canvasSpreadsheetNode = nodesById.get(canvasSpreadsheetId);
  const canvasSpreadsheet = canvasVisible && (mode === 'select' || mode === 'hand')
    && isSpreadsheet(canvasSpreadsheetNode) && !canvasSpreadsheetNode.hidden ? canvasSpreadsheetNode : null;
  useEffect(() => {
    if (canvasSpreadsheetId && (!isSpreadsheet(canvasSpreadsheetNode) || canvasSpreadsheetNode.hidden)) {
      setSpreadsheetEdit(null);
    }
  }, [canvasSpreadsheetId, canvasSpreadsheetNode]);
  useEffect(() => {
    if (!canvasMarkdownId || dialog) return;
    const listeners = new AbortController();
    function leaveEditor() {
      listeners.abort();
      closeCanvasMarkdown(false);
      workspaceSwitchRef.current?.flush(new Set([canvasMarkdownId])).catch(error => notify(error.message, true));
    }
    if (!canvasMarkdown || !canvasFocused) {
      leaveEditor();
      return;
    }
    function dismissOutside(event) {
      // The card header, resize handles and editor controls share the same editing session.
      if (event.target.closest?.('.react-flow__node')?.dataset.id === canvasMarkdownId
        || document.querySelector('dialog[open]')) return;
      leaveEditor();
    }
    const { signal } = listeners;
    document.addEventListener('pointerdown', dismissOutside, { capture: true, signal });
    document.addEventListener('focusin', dismissOutside, { capture: true, signal });
    window.addEventListener('blur', dismissOutside, { signal });
    return () => listeners.abort();
  }, [canvasMarkdownId, canvasMarkdown, canvasFocused, dialog]);
  const tabItems = useMemo(() => Array.from(nodesById.values())
    .filter(node => node.kind === 'chat' || canEditMarkdown(node) || isDocument(node))
    .map(node => ({ id: node.id, title: node.title, pinnable: canvasNodeIds.has(node.id),
      kind: isSpreadsheet(node) ? 'spreadsheet' : isPresentation(node) ? 'presentation' : canEditMarkdown(node) ? 'markdown' : 'chat' }))
    .sort((a, b) => tabOrder.compare(a.title, b.title)), [nodesById, canvasNodeIds]);
  const markdownDocuments = workspace.panes.flatMap(pane => pane.tabs.map(id => nodesById.get(id)).filter(canEditMarkdown));
  const activeMarkdownIds = activeTabs.filter(id => canEditMarkdown(nodesById.get(id)));
  if (canvasMarkdownNode?.kind === 'markdown' && !markdownDocuments.includes(canvasMarkdownNode)) {
    markdownDocuments.push(canvasMarkdownNode);
  }
  if (canvasMarkdown && !activeMarkdownIds.includes(canvasMarkdown.id)) activeMarkdownIds.push(canvasMarkdown.id);
  const activeMarkdownKey = activeMarkdownIds.join(',');
  const inlineId = selected?.kind === 'chat' && openedChatId === selected.id && !canEditMarkdown(selected)
    && (mode === 'select' || mode === 'hand') ? selected.id : null;
  const compactCanvas = canvasSize.width < 450;
  const largeEditor = Boolean(inlineId && largeChatId === inlineId);
  const editorWidth = Math.min(largeEditor ? 720 : 430, Math.max(285, canvasSize.width - 36));
  const imageContext = contextByChat.get(inlineId)?.some(source => source.kind === 'image');
  const editorHeight = Math.min(largeEditor ? 660 : imageContext ? 528 : 418, Math.max(295, canvasSize.height - 100));
  const toastTimer = useRef(null);
  const [canvasFitPending, setCanvasFitPending] = useState(!viewport.defaultViewport && visibleNodes.length > 0);
  const initialFit = useRef(canvasFitPending);
  const fitInitialChats = useRef(!viewport.defaultViewport);
  const restoredChat = useRef(viewport.defaultViewport ? previous.openedChatId : null);
  const placedChat = useRef(null);
  const canvas = useRef(null);
  const canvasFoot = useRef(null);
  const drawingRef = useRef(null);
  const reconnecting = useRef(null);
  const persistedEdges = useRef(initialBoard.edges);
  const canvasPointer = useRef(null);
  const presentationPicker = useRef(null);
  const markdownPicker = useRef(null);
  const markdownPosition = useRef(null);
  const activeRequests = useRef(new Set());
  const activeChatTurns = useRef(new Map());
  const composerSubmissions = useRef(new Map());
  const steeringRequests = useRef(new Map());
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
  const menuAvailable = contextMenu && (contextMenu.ids.length ? contextNodes.length > 0 : contextMenu.createFolder)
    && (!contextMenu.edgeId || contextEdge);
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

  async function switchFolder(chooseWorkspace, trail = [], nodeId) {
    if (switchingCanvasRef.current) return;
    checkSheets();
    if (activeRequests.current.size) throw new Error('Дождись завершения работы Codex, прежде чем менять папку.');
    switchingCanvasRef.current = true;
    setSwitchingCanvas(true);
    try {
      await drawingRef.current?.flush();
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
        await saveWorkspaceSession(workspaceId, { tabs: workspace, markdown, chatDrafts, chatFiles, runOptions,
          chatQueues: chatQueuesRef.current });
      } catch {
        if (markdown.length || Object.keys(chatDrafts).length || Object.values(chatFiles).some(files => files.length)
            || Object.keys(chatQueuesRef.current).length) {
          throw new Error('Не удалось сохранить черновики для переключения. Сохрани изменения и попробуй снова.');
        }
      }
      workspaceSwitchRef.current.allowNavigation();
      saveCanvasFolderTrail(targetId, trail);
      if (!targetId) rememberWorkspace(null);
      window.location.replace(workspaceNavigationURL(targetId, nodeId));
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

  function goBackToFolder() {
    if (!previousFolder) {
      if (parentFolder) selectFolder(parentFolder.id);
      return;
    }
    switchFolder(async () => {
      const { workspaces } = await workspaceCatalog();
      setWorkspaces(workspaces);
      if (!workspaces.some(item => item.id === previousFolder.id)) throw new Error('Предыдущая доска недоступна.');
      return previousFolder.id;
    }, folderTrail.slice(0, previousFolderIndex)).catch(error => notify(error.message, true));
  }

  function createFolder(title, template) {
    return switchFolder(async () => {
      const { workspace } = await workspaceCatalog({ title, template });
      setWorkspaces(current => [...current, workspace]);
      return workspace.id;
    });
  }

  function openFolder(path, trail) {
    return switchFolder(async () => {
      const { workspace } = await workspaceCatalog({ path });
      setFolderHidden(workspace.id, false);
      return workspace.id;
    }, trail);
  }

  function openWorkspaceLink(node) {
    switchFolder(async () => {
      const { workspaces } = await workspaceCatalog();
      setWorkspaces(workspaces);
      if (!workspaces.some(item => item.id === node.targetWorkspaceId)) throw new Error('Доска недоступна.');
      return node.targetWorkspaceId;
    }, [...folderTrail, workspaceId]).catch(error => notify(error.message, true));
  }

  function addWorkspaceLink(point, targetWorkspaceId) {
    const pos = insertionPosition('workspace', null, point);
    if (!canvasFocused) dispatchWorkspace({ type: 'select', tabId: CANVAS_TAB_ID });
    changeMode('select');
    setDialog({ kind: 'workspace', pos, targetWorkspaceId });
    loadWorkspaces();
  }

  function removeWorkspaceLink(node) {
    setDialog({ kind: 'workspace', node });
  }

  function requestRemoval(items, action) {
    if (!items.length) return;
    const node = items.length === 1 ? items[0] : null;
    if (node?.kind === 'workspace') return removeWorkspaceLink(node);
    if (node?.kind === 'frame' || node?.kind === 'folder') {
      setDialog({ kind: 'trash', node, title: node.title, path: boardRef.current.root + '/' + node.path });
      return;
    }
    if (!items.every(canHideCard) && (action === 'hide' || !items.every(canDeleteCard))) {
      notify('Убери папки и ссылки на доски из выделения. Их можно удалить по отдельности.');
      return;
    }
    setDialog({ kind: 'remove', ...planCardRemoval(items, action) });
  }

  async function changeVisibility(items, hidden) {
    if (hidden) return requestRemoval(items, 'hide');
    try {
      await saveVisibility(items, false);
      locateCard(items[0].id);
      notify('Карточка возвращена на канвас');
    } catch (error) {
      notify(error.message, true);
    }
  }

  async function saveVisibility(items, hidden) {
    const ids = items.map(item => item.id);
    const affected = new Set(ids);
    const pendingEdges = edgeWrite.current;
    await queueNodeWrite(ids, async () => {
      await pendingEdges;
      const updated = await api('/nodes/visibility', 'PATCH', { ids, hidden });
      persistedEdges.current = updated.edges;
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
    }
  }

  const removalActions = { onVisibility: changeVisibility, onRemove: requestRemoval };

  async function copyWorkspaceLink(node) {
    try {
      await navigator.clipboard.writeText(new URL(workspacePageURL(node.targetWorkspaceId), location.origin).href);
      notify('Ссылка скопирована. Вставь её на другую доску.');
    } catch {
      notify('Не удалось скопировать ссылку. На другой доске выбери «Доска» → «Существующая».', true);
    }
  }

  async function copyFolderPath() {
    try {
      await navigator.clipboard.writeText(board.root);
      notify('Путь папки скопирован');
    } catch {
      notify('Не удалось скопировать путь папки.', true);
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
    openFolder(folderPath, [...folderTrail, workspaceId]).catch(error => notify(error.message, true));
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
      mergeSyncedNodes(nodes, baseline, fit || fitInitialChats.current);
      fitInitialChats.current = false;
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
      refreshPresentations();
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
    const missing = id => id !== CANVAS_TAB_ID && !workspace.sites?.[id] && !validIds.has(id);
    if (workspace.panes.some(pane => pane.tabs.some(missing)) || workspace.closed.some(item => missing(item.tabId))) {
      dispatchWorkspace({ type: 'restore', validIds });
    }
  }, [linkedNotes.status, folderChats.status, tabItems, workspace]);

  useLayoutEffect(() => {
    try { localStorage.setItem(tabsStorageKey, JSON.stringify(workspace)); } catch { /* In-memory tabs still work. */ }
  }, [workspace]);

  useLayoutEffect(() => {
    saveCanvasSession(workspaceId, {
      selectedIds, openedChatId, largeChatId, minimap, navigatorOpen, detailsOpen, toolId: mode, presentationId,
    });
  }, [selectedIds, openedChatId, largeChatId, minimap, navigatorOpen, detailsOpen, mode, presentationId]);

  useEffect(() => {
    const activate = () => {
      if (!switchingCanvasRef.current && !document.hidden) rememberWorkspace(workspaceId);
    };
    window.addEventListener('focus', activate);
    return () => window.removeEventListener('focus', activate);
  }, []);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setCanvasSize({ width, height });
    });
    observer.observe(canvas.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    // Resuming an expanded chat is not an instruction to pan back to it.
    // In particular, ignore the initial ResizeObserver pass and late history.
    if (restoredChat.current && openedChatId === restoredChat.current && largeChatId === previous.largeChatId) return;
    restoredChat.current = null;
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
      // Respect the scale the user chose for placement. Only pan if the
      // expanded composer would fall outside the visible canvas.
      const zoom = placedChat.current === inlineId ? current.zoom : Math.max(0.25, Math.min(
        1.15, Math.max(0.9, current.zoom),
        (canvasSize.width - left - right) / editorWidth,
        (canvasSize.height - top - bottom) / editorHeight,
      ));
      placedChat.current = null;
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
  }, [inlineId, openedChatId, largeChatId, previous, canvasVisible, compactCanvas, canvasSize, editorWidth, editorHeight, flow.getViewport, flow.setViewport]);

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
      return !dialog && !document.querySelector('dialog[open]') && !switchingCanvasRef.current && canvasFocused
        && !target?.closest?.(`input, textarea, select, [contenteditable="true"], .pinned-panel, ${canvasEditors}`);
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
        const url = webLink(clipboard?.getData('text/plain') || clipboard?.getData('text/uri-list'));
        if (!url) return;
        const point = canvasInsertionPoint();
        const page = new URL(url);
        if (page.origin === location.origin && page.pathname === '/' && page.searchParams.has('workspace')) {
          const target = page.searchParams.get('workspace');
          if (!target || target === workspaceId || !workspaces.some(item => item.id === target)) return;
          event.preventDefault();
          addWorkspaceLink(point, target);
        } else {
          event.preventDefault();
          const parent = frameAt(point, targetsRef.current);
          changeMode('select');
          closeContextMenu();
          createWebLink(url, parent, insertionPosition('link', parent, point)).catch(error => notify(error.message, true));
        }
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
      if (event.defaultPrevented || switchingCanvasRef.current || event.target.closest?.('dialog[open], .pinned-panel')) return;
      const cardEditor = event.target.closest?.(canvasEditors);
      if (cardEditor) {
        if (event.key === 'Escape' && !event.isComposing && !dialog && !presentationId) {
          event.preventDefault();
          if (cardEditor.matches('.canvas-markdown-editor')) closeCanvasMarkdown();
          else closeCanvasSpreadsheet();
        }
        return;
      }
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
        else if (canvasMarkdown) closeCanvasMarkdown();
        else if (canvasSpreadsheet) closeCanvasSpreadsheet();
        else if (mode === 'select') { closeChat(); setEdgeId(null); }
        else changeMode('select');
        return;
      }
      if (dialog || event.isComposing || event.target.closest?.('input, textarea, select, [contenteditable], [role="dialog"]')
        || event.metaKey || event.ctrlKey || event.altKey) return;
      const key = /^Key[A-Z]$/.test(event.code) ? event.code.slice(3).toLowerCase() : event.key.toLowerCase();
      if (event.code === 'Space' && !showGraph && !event.target.closest?.('button, a')) {
        event.preventDefault();
        setSpaceHeld(true);
        return;
      }
      if (key === 'm' && !showGraph && !event.repeat) {
        setMinimap(value => !value);
        return;
      }
      const tool = tools.find(item => item.key?.toLowerCase() === key);
      if (tool && !seeding && !event.repeat && !event.shiftKey) {
        event.preventDefault();
        if (tool.id === 'spreadsheet') setDialog({ kind: 'spreadsheet' });
        else if (tool.id === 'pin') activatePinTool();
        else changeMode(tool.id);
      }
      if (mode === 'select' && isRemovalKey(event)) {
        if (event.target.closest?.('.tree-row, .workspace-tab, .app-header')
          || event.target.matches?.('.navigator-body, .frame-inspector') || document.querySelector('dialog[open]')) return;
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
  }, [dialog, savingDialog, edgeId, selectedIds, seeding, mode, detailsOpen, navigatorOpen, showGraph, canvasFocused,
    presentationId, canvasMarkdown, canvasSpreadsheet, selected, workspaceTitle]);

  useEffect(() => {
    try { localStorage.setItem('codex-canvas-navigation', navigation); } catch { /* The preference remains in memory. */ }
  }, [navigation]);

  function changeMode(next, slot = null) {
    setMode(next);
    setPlacementSlot(slot);
    setNavigatorOpen(false);
    setLinkStart(null);
    dragItem.current = null;
    highlightFrame(null);
    if (next === 'draw' || next === 'link' || next === 'pin' || slot !== null) {
      closeChat();
      setEdgeId(null);
    }
    if (next === 'graph') {
      setEdgeId(null);
      setDetailsOpen(false);
    }
  }

  function mergeNode({ changedMarkdown, ...node }) {
    refreshLinkedFiles(changedMarkdown);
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
    const revision = folderRevision.current;
    const nodes = boardRef.current.nodes;
    const existing = nodes.find(node => node.kind === 'chat' && node.threadId === id);
    try {
      const node = existing ?? await api('/project/chats', 'POST', { id });
      if (!existing) {
        const updated = await api('/board');
        if (revision !== folderRevision.current) return;
        mergeSyncedNodes(updated.nodes, nodes);
      }
      openTab(node.id);
    } catch (error) {
      notify(error.message, true);
    }
  }

  function openPresentation(id) {
    closeContextMenu();
    setNavigatorOpen(false);
    setSpaceHeld(false);
    setPresentationId(id);
  }

  function openFromGraph(id) {
    const node = nodesById.get(id);
    if (node?.kind === 'workspace') return openWorkspaceLink(node);
    if (isDocument(node)) return openTab(id);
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

  function openSite(input, paneId) {
    if (switchingCanvasRef.current) return;
    const url = input === '' ? '' : siteAddress(input);
    closeContextMenu();
    if (url === null) return notify('Укажи адрес сайта за пределами Orbiwise.', true);
    setNavigatorOpen(false);
    const tabId = 'web-' + crypto.randomUUID();
    dispatchWorkspace({ type: 'open-site', tabId, paneId, value: { url } });
    return tabId;
  }

  function openTab(id, paneId) {
    const node = nodesById.get(id);
    if (node?.kind === 'link') return openSite(node.url, paneId);
    setNavigatorOpen(false);
    closeContextMenu();
    if (openedChatId === id) closeChat();
    if (canvasSpreadsheetId === id) setSpreadsheetEdit(null);
    if (canvasMarkdownId === id) closeCanvasMarkdown(false);
    dispatchWorkspace({ type: 'open', tabId: id, paneId });
    return id;
  }

  function closeCanvasMarkdown(restoreFocus = true) {
    if (!canvasMarkdownId) return;
    setCanvasMarkdownId(null);
    if (restoreFocus) {
      requestAnimationFrame(() => canvas.current
        ?.querySelector(`.react-flow__node[data-id="${CSS.escape(canvasMarkdownId)}"] .markdown-edit-on-canvas`)
        ?.focus({ preventScroll: true }));
    }
  }

  function openCanvasMarkdown(id) {
    const node = nodesById.get(id);
    if (switchingCanvasRef.current || id === canvasMarkdownId || node?.kind !== 'markdown'
      || node.hidden || !closeCanvasSpreadsheet(false)) return;
    closeContextMenu();
    closeChat();
    setSelectedId(id);
    setEdgeId(null);
    setSpaceHeld(false);
    changeMode('select');
    setCanvasMarkdownId(id);
    document.activeElement?.blur?.();
  }

  function closeCanvasSpreadsheet(restoreFocus = true) {
    if (!canvasSpreadsheetId) return true;
    try { checkSheets([canvasSpreadsheetId]); }
    catch (error) { notify(error.message, true); return false; }
    setSpreadsheetEdit(null);
    if (restoreFocus) {
      requestAnimationFrame(() => canvas.current
        ?.querySelector(`.react-flow__node[data-id="${CSS.escape(canvasSpreadsheetId)}"] .spreadsheet-edit-on-canvas`)
        ?.focus({ preventScroll: true }));
    }
    return true;
  }

  function openCanvasSpreadsheet(id, cell) {
    if (switchingCanvasRef.current || id === canvasSpreadsheetId || !isSpreadsheet(nodesById.get(id))
      || !closeCanvasSpreadsheet(false)) return;
    closeCanvasMarkdown(false);
    closeContextMenu();
    closeChat();
    setSelectedId(id);
    setEdgeId(null);
    setSpaceHeld(false);
    changeMode('select');
    setSpreadsheetEdit({ id, cell });
    document.activeElement?.blur?.();
  }

  function openBesideCanvas(id) {
    const other = workspace.panes.find(pane => !pane.tabs.includes(CANVAS_TAB_ID));
    const tabId = openTab(id, other?.id);
    if (!other && tabId) dispatchWorkspace({ type: 'split', tabId });
  }

  function pickTab(id, paneId) {
    if (switchingCanvasRef.current) return;
    if (id !== null) return openTab(id, paneId);
    setDialog({ kind: 'chat', pos: newTabPosition(), paneId });
  }

  // Items created from a tab have no click position on the canvas.
  function newTabPosition(kind = 'chat') {
    const center = canvasInsertionPoint();
    const { width, height } = dimensions(kind);
    const x = Math.round(center.x - width / 2);
    let y = Math.round(center.y - height / 2);
    const nearby = visibleNodes.filter(node => !node.parentId && node.x < x + width + 20
      && node.x + node.width + 20 > x).sort((a, b) => a.y - b.y);
    for (const node of nearby) {
      if (node.y < y + height + 20) y = Math.max(y, node.y + node.height + 20);
    }
    return { x, y };
  }

  function updateShortcuts(next) {
    setChatSlots(next);
    try { saveChatShortcuts(workspaceId, next); }
    catch { notify('Привязки будут действовать только до перезагрузки. Проверь доступ к локальному хранилищу.', true); }
  }

  function openShortcutTab(id) {
    // Let newly mounted composers autofocus even when the shortcut came
    // from the tab strip. A visible split pane is already mounted.
    if (document.activeElement?.matches('[role="tab"]')) document.activeElement.blur();
    openTab(id);
    document.querySelector('.chat-tab[data-chat-id="' + CSS.escape(id) + '"] .message-editor textarea')?.focus({ preventScroll: true });
  }

  function launchShortcut(index, configure = false) {
    if (switchingCanvasRef.current || seeding || dialog || presentationId || launchingSlot !== null) return;
    closeContextMenu();
    const slot = chatSlots[index];
    const chat = slot && shortcutChat(slot, nodesById);
    if (configure || (!chat && !slot?.model)) {
      if (placementSlot !== null) changeMode('select');
      setDialog({ kind: 'shortcuts', initial: index });
      return;
    }
    if (chat) {
      if (placementSlot !== null) changeMode('select');
      return openShortcutTab(chat.id);
    }
    if (placementSlot === index) return changeMode('select');
    document.activeElement?.blur?.();
    dispatchWorkspace({ type: 'select', tabId: CANVAS_TAB_ID });
    changeMode('chat', index);
  }

  async function placeQuickChat(index, parent, point) {
    if (launchingSlot !== null || switchingCanvasRef.current) return;
    const slot = chatSlots[index];
    changeMode('select');
    setLaunchingSlot(index);
    try {
      const { model, effort } = slot;
      const name = shortcutTitle(slot).replace(/[\\/:]/gu, '-').slice(0, 90);
      const titles = new Set(board.nodes.filter(node => node.kind === 'chat').map(node => node.title));
      let title = name;
      for (let n = 2; titles.has(title); n++) title = name + ' ' + n;
      const bounds = { ...insertionPosition('chat', parent, point), ...dimensions('chat', parent) };
      const created = await queueNodeWrite('quick-chat', () =>
        createCanvasNode({ kind: 'chat', title, autoTitle: true, runDefaults: { model, effort } }, parent, bounds));
      mergeNode(created);
      if (slot.action === 'pin') {
        updateShortcuts(chatSlots.map((item, i) => i === index ? { action: 'existing', chatId: created.id } : item));
      }
      if (!switchingCanvasRef.current) {
        placedChat.current = created.id;
        open(created.id);
      }
    } catch (error) {
      notify(error.message, true);
    } finally {
      setLaunchingSlot(null);
    }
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

  function toggleFloatingItem(id) {
    if (canvasNodeIds.has(id)) togglePin(workspaceId, id, workspaceTitle, nodesById.get(id)?.title);
  }

  function activatePinTool() {
    if (mode === 'select' && !edgeId && selected) toggleFloatingItem(selected.id);
    else changeMode(mode === 'pin' ? 'select' : 'pin');
  }

  function pinFromCanvas(id) {
    toggleFloatingItem(id);
    changeMode('select');
  }

  useLayoutEffect(() => {
    locateSource.current = (originId, id) => {
      if (originId !== workspaceId) {
        switchFolder(() => originId, [...folderTrail, workspaceId], id).catch(error => notify(error.message, true));
      } else {
        const node = nodesById.get(id);
        if (!node) notify('Исходная карточка недоступна.', true);
        else if (node.hidden) notify('Карточка скрыта. Её можно вернуть в «Содержимом папки».', true);
        else locateCard(id);
      }
    };
    return () => { locateSource.current = null; };
  });

  useEffect(() => {
    if (!locateOnLoad) return;
    history.replaceState(null, '', workspaceNavigationURL(workspaceId));
    locateSource.current?.(workspaceId, locateOnLoad);
  }, [locateOnLoad, locateSource]);

  function openMarkdown(id, knownDocument = nodesById.get(id)) {
    if (canEditMarkdown(knownDocument)) openTab(id);
  }

  async function openNote(sourceId, reference) {
    const chat = chatReference(reference);
    if (chat) {
      if (chat.workspace === workspaceId && nodesById.get(chat.id)?.kind === 'chat') openTab(chat.id);
      else notify('Чат недоступен в текущей папке.', true);
      return;
    }
    const sourcePath = linkDocumentsById.get(sourceId)?.path ?? nodesById.get(sourceId)?.path;
    const file = linkedFile(reference, sourcePath, boardRef.current.nodes);
    if (file) {
      if (isDocument(file)) openTab(file.id);
      else if (file.hidden) reveal(file.id);
      else locateCard(file.id);
      return;
    }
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
    discuss: id => discuss([nodesById.get(id)], true),
    suggest: (id, query) => noteIndex.suggest(linkDocumentsById.get(id)?.path ?? '', query),
    open: openNote,
  };

  function refreshLinkedFiles(ids) {
    if (!ids?.length) return;
    setMarkdownRevisions(current => {
      const updated = { ...current };
      for (const id of ids) updated[id] = (updated[id] ?? 0) + 1;
      return updated;
    });
    workspaceSwitchRef.current?.refresh(ids);
    refreshNoteLinks();
  }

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

  function makeDialog(kind, parent, point) {
    const pos = insertionPosition(kind, parent, point);
    const suggestion = kind === 'markdown' ? nextMarkdownName(boardRef.current.nodes, parent).slice(0, -3) : undefined;
    setDialog({ kind, parent, pos, suggestion });
    changeMode('select');
  }

  function newSidebarFolder(parentId, onCreated) {
    const parent = parentId && nodesById.get(parentId);
    if (parentId && parent?.kind !== 'frame') return notify('Папка больше недоступна.', true);
    setDialog({ kind: 'frame', parent, pos: insertionPosition('frame', parent), onCreated });
  }

  function insertionPosition(kind, parent, point) {
    const nodes = boardRef.current.nodes;
    if (!point) return parent ? placeInFrame(kind, parent, nodes) : placeAtRoot(nodes);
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

  async function createWebLink(input, parent, pos) {
    const url = webLink(input);
    if (!url) throw new Error('Введи ссылку, которая начинается с http:// или https://.');
    const node = await createCanvasNode({ kind: 'link', url }, parent, { ...pos, ...dimensions('link', parent) });
    mergeNode(node);
    open(node.id);
  }

  async function addFiles(files, point, parent = frameAt(point, targetsRef.current)) {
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

  async function addSpreadsheet({ title, file }) {
    if (savingDialog || switchingCanvasRef.current) return;
    setSavingDialog(true);
    try {
      const bounds = { ...newTabPosition('spreadsheet'), ...spreadsheetSize };
      const node = file ? await importCanvasFile(file, 'spreadsheet', bounds)
        : await api('/spreadsheets', 'POST', { title, ...bounds });
      mergeNode(node);
      setDialog(null);
      changeMode('select');
      if (file) requestAnimationFrame(() => openTab(node.id));
    } finally { setSavingDialog(false); }
  }

  async function importPresentations(files) {
    const decks = Array.from(files).filter(file => canvasFileKind(file) === 'presentation');
    if (!decks.length) {
      if (files.length) notify('Выбери файл PPTX, PPT, ODP или PDF.', true);
      return;
    }
    changeMode('select');
    closeContextMenu();
    const { left, top, width, height } = canvas.current.getBoundingClientRect();
    const center = flow.screenToFlowPosition({ x: left + width / 2, y: top + height / 2 });
    const pos = { x: center.x - presentationSize.width / 2, y: center.y - presentationSize.height / 2 };
    // A file picker has no drop target. Leave room for a row of cards, keeping
    // existing notes and folder frames clear even on a crowded board.
    const gap = 28;
    const stride = presentationSize.width + gap;
    const row = visibleNodes.filter(item => !item.parentId && item.y < pos.y + presentationSize.height + gap
      && item.y + item.height + gap > pos.y).sort((a, b) => a.x - b.x);
    for (const item of row) {
      if (item.x < pos.x + stride * decks.length && item.x + item.width + gap > pos.x) pos.x = item.x + item.width + gap;
    }
    const added = [];
    for (const file of decks) {
      try {
        const node = await importCanvasFile(file, 'presentation', { ...presentationSize, ...pos });
        mergeNode(node);
        added.push({ id: node.id });
        pos.x += stride;
      } catch (error) {
        notify(error.message, true);
      }
    }
    if (added.length) {
      open(added[0].id);
      requestAnimationFrame(() => flow.fitView({ ...boardFitOptions(canvasFoot.current), nodes: added, duration: 210 }));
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

  async function fitInside(parentId, bounds, onResize = mergeNode) {
    let child = bounds;
    while (parentId) {
      child = await queueNodeWrite(parentId, async lastSaved => {
        const parent = lastSaved ?? boardRef.current.nodes.find(node => node.id === parentId);
        if (!parent) return;
        const width = Math.max(parent.width, child.x + child.width + 14);
        const height = Math.max(parent.height, child.y + child.height + 14);
        if (width === parent.width && height === parent.height) return parent;
        const updated = await api('/nodes/' + parent.id, 'PATCH', { width, height });
        onResize(updated);
        return updated;
      });
      parentId = child?.parentId;
    }
  }

  async function createCanvasNode(input, parent, bounds) {
    // Apply frame resizes together with the new child, even when WebKit
    // is observing the parent. Failed creates still keep any saved resizes.
    const resized = new Map();
    try {
      if (parent) await fitInside(parent.id, bounds, frame => resized.set(frame.id, frame));
      return await api('/nodes', 'POST', { ...input, parentId: parent?.id ?? null, ...bounds });
    } finally {
      if (resized.size) setBoard(current => ({
        ...current,
        nodes: current.nodes.map(frame => {
          const size = resized.get(frame.id);
          return size ? { ...frame, width: size.width, height: size.height } : frame;
        }),
      }));
    }
  }

  function discuss(items, beside = false) {
    closeContextMenu();
    if (items.length > maxSources) return notify('Для чата можно выбрать до ' + maxSources + ' карточек.', true);
    const first = items[0];
    const parent = first.parentId && nodesById.get(first.parentId);
    const folder = parent && items.every(item => item.parentId === parent.id) ? parent : null;
    const pos = insertionPosition('chat', folder);
    if (!folder && !first.parentId) {
      // Prefer a free slot beside the source, preserving all existing card positions.
      const size = dimensions('chat');
      pos.x = Math.round(first.x + first.width + 95);
      pos.y = Math.round(first.y + (first.height - size.height) / 2);
      const row = visibleNodes.filter(item => !item.parentId && item.y < pos.y + size.height + 28
        && item.y + item.height + 28 > pos.y).sort((a, b) => a.x - b.x);
      for (const item of row) {
        if (item.x < pos.x + size.width + 28 && item.x + item.width + 28 > pos.x) pos.x = item.x + item.width + 95;
      }
    }
    setDialog({ kind: 'chat', parent: folder, pos, sources: items, beside,
      suggestion: ('Обсудить · ' + first.title).slice(0, 100) });
  }

  async function flushForMove(pendingEdges = edgeWrite.current, includedId) {
    await pendingEdges;
    const editor = workspaceSwitchRef.current;
    const ids = new Set(editor.drafts().map(([id]) => id));
    if (includedId) ids.add(includedId);
    await editor.flush(ids);
  }

  function rename(node) {
    setDialog({ kind: node.kind, node, parent: nodesById.get(node.parentId) });
  }

  async function submitTitle(input, chatPreset) {
    if (dialog?.kind === 'trash') return moveToTrash();
    const title = input.trim();
    if (dialog?.kind === 'edge') {
      saveEdges(boardRef.current.edges.map(edge => edge.id === dialog.edge.id ? { ...edge, label: title || undefined } : edge));
      setDialog(null);
      return;
    }
    if (!dialog || savingDialog || (!title && (dialog.node || !['chat', 'markdown'].includes(dialog.kind)))) return;
    setSavingDialog(true);
    try {
      const { node, kind, parent, pos, sources } = dialog;
      if (!node && kind === 'link') {
        await createWebLink(title, parent, pos);
        setDialog(null);
        return;
      }
      if (canRenameMarkdownFile(node)) {
        const pendingEdges = edgeWrite.current;
        const updated = await queueNodeWrite(node.id, async () => {
          await flushForMove(pendingEdges, node.id);
          return api('/nodes/' + node.id, 'PATCH', { title, expectedPath: node.path });
        });
        mergeNode({ ...updated, changedMarkdown: [...new Set([node.id, ...(updated.changedMarkdown ?? [])])] });
        setDialog(null);
        notify('Файл переименован');
        return;
      }
      if (node) await flushForMove();
      if (sources) await workspaceSwitchRef.current.flush(new Set(sources.map(source => source.id)));
      let item;
      if (node?.kind === 'sticky') {
        item = await saveStickyField(node.id, 'title', title);
      } else if (node?.kind === 'chat') {
        const { titleSyncError, ...updated } = await queueNodeWrite(node.id, () => api('/nodes/' + node.id, 'PATCH', { title }));
        item = updated;
        if (titleSyncError) notify(titleSyncError, true);
      } else if (node) {
        item = await api('/nodes/' + node.id, 'PATCH', { title });
      } else {
        const bounds = { ...pos, ...dimensions(kind, parent) };
        if (kind === 'markdown') {
          const stem = title.replace(/\.(?:md|markdown)$/iu, '').trim();
          if (!stem || /^\.+$/u.test(stem) || /[<>:"/\\|?*\p{Cc}]/u.test(stem)) {
            throw new Error('Введи корректное имя файла.');
          }
          const file = new File([], stem + '.md', { type: 'text/markdown' });
          item = await importCanvasFile(file, kind, { ...bounds, parentId: parent?.id ?? null });
        } else {
          const autoTitle = kind === 'chat' && (!title || title === dialog.suggestion);
          item = await createCanvasNode({ kind, title: title || undefined, chatPreset, ...(autoTitle && { autoTitle }) }, parent, bounds);
        }
      }
      if (node?.kind !== 'sticky') mergeNode(item);
      setDialog(null);
      if (dialog.onCreated) dialog.onCreated(item);
      else if (sources) {
        addConnections(sources.map(source => ({ source: source.id, target: item.id })), item);
        if (dialog.beside) dispatchWorkspace({ type: 'fork', sourceId: sources[0].id, tabId: item.id });
        else openTab(item.id);
      }
      else if (dialog.paneId) openTab(item.id, dialog.paneId);
      else if (node?.kind !== 'chat') open(item.id);
      if (!node && kind === 'markdown' && parent) await fitInside(parent.id, item).catch(error => notify(error.message, true));
      if (node?.kind === 'frame') {
        const updated = await api('/board');
        setBoard(updated);
      }
      if (!node && kind === 'frame') notify('Папка создана');
    } catch (error) {
      setDialog(current => current && { ...current, error: error.message });
    } finally {
      setSavingDialog(false);
    }
  }

  function applyTrashBoard(updated, affects, deletedChats = []) {
    folderRevision.current++;
    persistedEdges.current = updated.edges;
    const present = new Set(updated.nodes.map(item => item.id));
    setBoard(updated);
    setSelectedIds(current => current.filter(id => present.has(id)));
    setEdgeId(current => updated.edges.some(edge => edge.id === current) ? current : null);
    setLinkStart(current => present.has(current) ? current : null);
    setPresentationId(current => present.has(current) ? current : null);

    // Imported chats may not have a Markdown file yet. Remove them by card
    // and thread ID as well as by path, including any previous catalog entry.
    const chatIds = new Set(deletedChats.map(item => item.id));
    const threadIds = new Set(deletedChats.map(item => item.threadId).filter(Boolean));
    if (chatIds.size) {
      const clearChats = current => {
        const next = { ...current };
        for (const id of chatIds) delete next[id];
        return next;
      };
      setChatDrafts(clearChats);
      setChatFiles(clearChats);
      chatQueuesRef.current = clearChats(chatQueuesRef.current);
      setChatQueues(chatQueuesRef.current);
      setRunOptions(clearChats);
      setChatActivity(clearChats);
      setChatHistoryStatus(clearChats);
      setLargeChatId(id => chatIds.has(id) ? null : id);
      for (const id of chatIds) chatScrollPositions.current.delete(id);
    }

    // Drop deleted tabs even when pinned, without adding them to the reopen list.
    const validIds = new Set([...workspace.panes.flatMap(pane => pane.tabs), ...workspace.closed.map(item => item.tabId)]);
    for (const id of validIds) {
      const item = nodesById.get(id);
      if (chatIds.has(id) || (item && affects(item.artifactPath ?? item.path))) validIds.delete(id);
    }
    dispatchWorkspace({ type: 'restore', validIds });
    setLinkedNotes(current => {
      const documents = current.documents.filter(document => !affects(document.path));
      const ids = new Set(documents.map(document => document.id));
      return { ...current, documents, folders: current.folders?.filter(path => !affects(path)),
        edges: current.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)) };
    });
    setFolderChats(current => ({ ...current, chats: current.chats.filter(chat => !threadIds.has(chat.id) && !affects(chat.folder)) }));
    refreshNoteLinks();
    loadFolderChats();
  }

  async function confirmRemoval() {
    if (savingDialog) return;
    setSavingDialog(true);
    const { items, deleting } = dialog;
    const removed = [];
    let updated;
    try {
      if (!deleting) {
        await saveVisibility(items, true);
        notify(items.length === 1 ? 'Карточка скрыта' : 'Карточки скрыты');
      } else {
        checkSheets(items.map(item => item.id));
        const chats = items.filter(item => item.kind === 'chat');
        for (const chat of chats) {
          if (activeRequests.current.has(chat.id)) throw new Error('Дождись завершения работы Codex.');
          if (historyRequests.current.has(chat.id)) throw new Error('Дождись загрузки истории и открой подтверждение заново.');
          if (chatDrafts[chat.id]?.trim() || chatFiles[chat.id]?.length || chatQueuesRef.current[chat.id]?.length) {
            throw new Error('В чате «' + chat.title + '» есть неотправленное сообщение или вложение. Сохрани их перед удалением.');
          }
        }
        // Save the entire selection before moving the first file. Never follow a
        // rename to a path that wasn't shown in the confirmation dialog.
        const paths = new Set(items.flatMap(removalPaths).map(path => path.normalize('NFC')));
        const ids = new Set(items.map(item => item.id));
        const editor = workspaceSwitchRef.current;
        for (const [id, draft] of editor.drafts()) {
          if (paths.has(draft.path?.normalize('NFC'))) ids.add(id);
        }
        await editor.flush(ids);
        await Promise.all([...nodeWrites.current.values(), edgeWrite.current]);
        if (items.some(item => item.kind === 'sticky' && hasStickerDraft(item.id))) {
          throw new Error('Сначала сохрани изменения в стикере.');
        }
        const current = new Map(boardRef.current.nodes.map(item => [item.id, item]));
        for (const item of items) {
          const node = current.get(item.id);
          if (!node || node.path !== item.path || node.artifactPath !== item.artifactPath || node.threadId !== item.threadId || node.url !== item.url) {
            throw new Error('Карточка изменилась. Открой подтверждение заново.');
          }
        }
        // Each DELETE returns a full board. Keep the last confirmed state even
        // if the system refuses a later file, and never retry a successful move.
        try {
          for (const item of items) {
            const { url, body } = removalRequest(item);
            const result = await api(url, 'DELETE', body);
            updated = result.board;
            removed.push(item);
          }
        } finally {
          if (updated) {
            const moved = new Set(removed.flatMap(removalPaths).map(path => path.normalize('NFC')));
            applyTrashBoard(updated, path => moved.has(path?.normalize('NFC')), removed.filter(item => item.kind === 'chat'));
          }
        }
        if (items.every(item => item.kind === 'link')) notify(items.length === 1 ? 'Ссылка удалена' : 'Ссылки удалены');
        else if (!chats.length && !items.some(item => item.kind === 'link')) notify(items.length === 1 ? 'Файл перемещён в Корзину' : 'Файлы перемещены в Корзину');
        else notify(items.length === 1 ? 'Чат удалён из Orbiwise' : 'Выбранные карточки удалены');
      }
      setDialog(null);
    } catch (error) {
      const next = planCardRemoval(items.slice(removed.length), deleting ? 'delete' : 'hide');
      const prefix = removed.some(item => !item.path) ? 'Уже удалено — ' : 'Уже в Корзине — ';
      const progress = removed.length ? prefix + removed.length + '. ' : '';
      setDialog({ kind: 'remove', ...next, error: progress + error.message });
    } finally {
      setSavingDialog(false);
    }
  }

  async function moveToTrash() {
    if (savingDialog) return;
    setSavingDialog(true);
    try {
      const { node, folder } = dialog;
      const { root, nodes } = boardRef.current;
      const normalizePath = path => (isWindows ? path.replaceAll('\\', '/') : path).normalize('NFC');
      const rootPath = normalizePath(root);
      const target = normalizePath(dialog.path);
      const affects = file => {
        if (typeof file !== 'string') return false;
        const absolute = file ? rootPath + '/' + normalizePath(file) : rootPath;
        return absolute === target || absolute.startsWith(target + '/');
      };
      const editor = workspaceSwitchRef.current;
      checkSheets(nodes.filter(item => affects(item.path)).map(item => item.id));
      if (editor.isSaving() || editor.drafts().some(([, draft]) => affects(draft.path))) {
        throw new Error('Сохрани изменения в заметках перед удалением папки.');
      }
      const draftsInFolder = nodes.some(item => {
        if (item.kind !== 'chat' || !(chatDrafts[item.id]?.trim() || chatFiles[item.id]?.length || chatQueuesRef.current[item.id]?.length)) return false;
        return affects(item.workingDirectory ?? item.path ?? nodesById.get(item.parentId)?.path ?? '');
      });
      if (draftsInFolder) {
        throw new Error('В папке есть неотправленные сообщения. Сохрани их перед удалением.');
      }
      await Promise.all([...nodeWrites.current.values(), edgeWrite.current]);
      const result = node ? await api('/nodes/' + node.id, 'DELETE', {})
        : await workspaceCatalog({}, '/' + folder.id, 'DELETE');
      if (result.workspaces) setWorkspaces(result.workspaces);
      if (result.workspaces && !result.workspaces.some(item => item.id === workspaceId)) {
        editor.allowNavigation();
        rememberWorkspace(null);
        window.location.replace(workspaceNavigationURL(null));
        return;
      }
      if (result.board || target.startsWith(rootPath + '/')) {
        applyTrashBoard(result.board ?? await api('/board'), affects);
      }
      setDialog(null);
      notify('Папка перемещена в Корзину');
    } catch (error) {
      setDialog(current => current && { ...current, error: error.message });
    } finally {
      setSavingDialog(false);
    }
  }

  function placeAt(event, kind) {
    const point = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    if (kind === 'workspace') return addWorkspaceLink(point);
    const parent = frameAt(point, targets);
    if (kind === 'chat' && placementSlot !== null) return placeQuickChat(placementSlot, parent, point);
    if (kind === 'sticky') addSticker(parent, point);
    else makeDialog(kind, parent, point);
  }

  function saveEdges(edges) {
    boardRef.current = { ...boardRef.current, edges };
    setBoard(current => ({ ...current, edges }));
    const write = edgeWrite.current
      .catch(() => {})
      // A fork queued before this write can add incoming edges while we wait.
      .then(async () => {
        const { edges } = boardRef.current;
        await workspaceSwitchRef.current.flush(changedSources(persistedEdges.current, edges, nodesById));
        const result = await api('/edges', 'PUT', { edges, compact: true });
        persistedEdges.current = result.edges;
        refreshLinkedFiles(result.changedMarkdown);
      })
      .catch(async error => {
        notify(error.message, true);
        const saved = edgeWrite.current === write ? await api('/board').catch(() => null) : null;
        if (saved && edgeWrite.current === write) {
          persistedEdges.current = saved.edges;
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

  function connectionBounds(item) {
    const node = flow.getInternalNode(item.id);
    return { ...(node?.internals.positionAbsolute ?? absolutePosition(item, boardRef.current.nodes)),
      width: node?.measured?.width ?? item.width, height: node?.measured?.height ?? item.height };
  }

  function addConnections(connections, newNode) {
    const available = newNode ? new Map(nodesById).set(newNode.id, newNode) : nodesById;
    const next = [...boardRef.current.edges];
    for (const connection of connections) {
      const pair = boardConnection(connection, available, connectionBounds, next);
      if (!pair || next.some(edge => edge.source === pair.source && edge.target === pair.target)) continue;
      next.push({ id: crypto.randomUUID(), ...pair });
    }
    if (next.length !== boardRef.current.edges.length) saveEdges(next);
  }

  function connect(connection) {
    addConnections([connection]);
    if (mode === 'link') changeMode('select');
  }

  function reconnect(previous, connection) {
    const saved = boardRef.current.edges;
    const pair = boardConnection(connection, nodesById, connectionBounds, saved.filter(edge => edge.id !== previous.id));
    if (!pair || saved.some(edge => edge.id !== previous.id && edge.source === pair.source && edge.target === pair.target)) return;
    saveEdges(saved.map(edge => edge.id === previous.id ? { ...edge, ...pair } : edge));
  }

  function dropConnection(event, state) {
    if (state.isValid || !state.fromNode || event.type === 'touchcancel') return;
    // Touch events keep their initial target, so hit-test at the release coordinates.
    const point = event.changedTouches?.[0] ?? event;
    const card = document.elementFromPoint(point.clientX, point.clientY)?.closest('.board-flow .react-flow__node');
    const target = card?.dataset.id;
    const source = state.fromNode.id;
    if (!target || target === source) return;
    const previous = reconnecting.current;
    const connection = { source, target, sourceHandle: state.fromHandle?.id };
    if (!previous) connect(connection);
    else reconnect(previous, previous.target === source
      ? { source: target, target: source, targetHandle: connection.sourceHandle } : connection);
  }

  function clickNode(event, item) {
    if (panning || event.target.closest?.(canvasEditors)) return;
    const node = board.nodes.find(entry => entry.id === item.id);
    if (!node) return;
    if (placementModes.has(mode)) placeAt(event, mode);
    else if (mode === 'pin') pinFromCanvas(node.id);
    else if (mode === 'link') {
      if (node.kind === 'workspace') return notify('Ссылки на доски служат для перехода между досками.');
      if (!linkStart) setLinkStart(node.id);
      else if (linkStart !== node.id) {
        connect({ source: linkStart, target: node.id });
      }
    } else if (mode === 'select') {
      setPaneFrameId(null);
      if ((event.metaKey || event.ctrlKey) && (node.kind === 'chat' || canEditMarkdown(node) || isDocument(node))) {
        openTab(node.id);
        return;
      }
      setNavigatorOpen(false);
      setEdgeId(null);
      setDetailsOpen(false);
    }
  }

  function openContextMenu(event, ids, { anchor = event.currentTarget, edgeId, picker = false, createFolder } = {}) {
    if (event.target.closest(nativeContextTargets)) return;
    event.preventDefault();
    event.stopPropagation();
    if (picker && contextMenu?.picker && contextMenu.anchor === anchor) return closeContextMenu();
    const bounds = anchor.getBoundingClientRect();
    const usePointer = !picker && Boolean(event.clientX || event.clientY);
    setContextMenu({
      ids, anchor, edgeId, picker, createFolder,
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
    // A later fork can depend on this node write. Only wait for earlier edge writes.
    const pendingEdges = edgeWrite.current;
    queueNodeWrite(id, async lastSaved => {
      let savedNode = lastSaved ?? boardRef.current.nodes.find(item => item.id === id);
      try {
        if (!savedNode) return;
        const changes = Object.fromEntries(Object.entries(patch).filter(([key, value]) => value !== savedNode[key]));
        if (!Object.keys(changes).length) return savedNode;
        if ('parentId' in changes) await flushForMove(pendingEdges);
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

  function updateChatQueue(id, update) {
    const items = chatQueuesRef.current[id] ?? [];
    const updated = update(items);
    if (updated === items) return;
    const next = { ...chatQueuesRef.current };
    if (updated.length) next[id] = updated;
    else delete next[id];
    chatQueuesRef.current = next;
    setChatQueues(next);
  }

  function clearSubmittedComposer(id, { submittedDraft, files }) {
    setChatDrafts(current => {
      if ((current[id] ?? '') !== submittedDraft) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
    if (files.length) setChatFiles(current => ({ ...current, [id]: (current[id] || []).filter(file => !files.includes(file)) }));
  }

  function sameSubmission(message, draft, files) {
    return message?.submittedDraft === draft && message.files.length === files.length
      && message.files.every((file, index) => file === files[index]);
  }

  function queuedMessage({ text, files, options }) {
    return { id: crypto.randomUUID(), text, files, options };
  }

  function preserveRejectedComposer(id, message, error) {
    if (sameSubmission(message, composer.current.drafts[id] ?? '', composer.current.files[id] ?? [])) return;
    updateChatQueue(id, items => [{ ...queuedMessage(message), status: 'failed', error }, ...items]);
  }

  function startQueued(id) {
    if (switchingCanvasRef.current || activeRequests.current.has(id) || writerLocked.has(id)) return;
    const first = chatQueuesRef.current[id]?.[0];
    if (!first || first.status) return;
    const node = boardRef.current.nodes.find(node => node.id === id);
    if (!node || node.archived || node.deferredHistory) return;
    updateChatQueue(id, ([head, ...rest]) => [{ ...head, status: 'sending' }, ...rest]);
    void sendTurn(id, first);
  }

  function removeQueued(id, messageId) {
    updateChatQueue(id, items => items.filter(item => item.id !== messageId || item.status === 'sending'));
    startQueued(id);
  }

  function retryQueued(id, messageId) {
    if (activeRequests.current.has(id) || writerLocked.has(id)) return;
    const first = chatQueuesRef.current[id]?.[0];
    if (first?.id !== messageId || first.status !== 'failed') return;
    updateChatQueue(id, ([head, ...rest]) => [{ ...head, status: undefined, error: undefined }, ...rest]);
    startQueued(id);
  }

  function send(id, text, submittedDraft, files, options, mode = 'send') {
    const node = boardRef.current.nodes.find(node => node.id === id);
    if (switchingCanvasRef.current || !node || node.archived || node.deferredHistory) return;
    const chatBusy = activeChatTurns.current.has(id);
    if (!chatBusy && writerLocked.has(id)) return;
    if (activeRequests.current.has(id) && !chatBusy) return;
    if (sameSubmission(composerSubmissions.current.get(id), submittedDraft, files)) return;
    const message = { text, submittedDraft, files, options };
    const turnId = activeChatTurns.current.get(id);
    if (mode === 'steer' && turnId && !steeringRequests.current.has(id)) {
      composerSubmissions.current.set(id, message);
      setRunning(current => current[id] ? { ...current, [id]: { ...current[id], steering: true } } : current);
      const request = steerChat(id, turnId, text, files).then(() => {
        clearSubmittedComposer(id, message);
      }).catch(error => {
        preserveRejectedComposer(id, message, error.message);
        notify(error.message, true);
      }).finally(() => {
        composerSubmissions.current.delete(id);
        steeringRequests.current.delete(id);
        setRunning(current => current[id] ? { ...current, [id]: { ...current[id], steering: false } } : current);
      });
      steeringRequests.current.set(id, request);
    } else if (chatBusy || chatQueuesRef.current[id]?.length) {
      updateChatQueue(id, items => [...items, queuedMessage(message)]);
      clearSubmittedComposer(id, message);
      startQueued(id);
    } else {
      composerSubmissions.current.set(id, message);
      void sendTurn(id, message);
    }
  }

  async function sendTurn(id, message) {
    const { text, files, options, id: queuedId } = message;
    activeRequests.current.add(id);
    activeChatTurns.current.set(id, null);
    let userSaved = false;
    let completed = false;
    let linkedSheets = [];
    setChatActivity(current => ({ ...current, [id]: [] }));
    setRunning(current => ({ ...current, [id]: { kind: 'chat', text: '', status: 'Подключение к Codex…' } }));
    try {
      await Promise.all([...nodeWrites.current.values(), edgeWrite.current]);
      // Context is read on the server. Don't let a pending autosave send stale text.
      const { nodes: sources } = linkedSources(boardRef.current, id);
      linkedSheets = sources.filter(isSpreadsheet).map(node => node.id);
      const notes = sources.filter(canEditMarkdown);
      if (notes.length) await workspaceSwitchRef.current.flush(new Set(notes.map(note => note.id)));
      await flushSheets(linkedSheets);
      await streamChat(id, { text, files, options: turnOptions(options, catalog.models) }, event => {
        if (event.node) mergeNode(event.node);
        if (event.type === 'node' && !userSaved) {
          userSaved = true;
          if (queuedId) updateChatQueue(id, items => items.filter(item => item.id !== queuedId));
          else {
            clearSubmittedComposer(id, message);
            composerSubmissions.current.delete(id);
          }
        }
        if (event.type === 'turn') {
          activeChatTurns.current.set(id, event.turnId);
          setRunning(current => ({ ...current, [id]: { ...current[id], turnId: event.turnId } }));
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
        }
      });
      completed = true;
    } catch (error) {
      const locked = !userSaved && /\balready has an active writer\b/i.test(error.message);
      if (locked) markWriterLocked(id);
      const reason = locked ? 'Чат открыт в Codex. Сообщение не отправлено.' : error.message;
      if (!userSaved && !queuedId) preserveRejectedComposer(id, message, reason);
      updateChatQueue(id, items => {
        const [first, ...rest] = items;
        if (!first || first.status === 'failed') return items;
        const message = first.id === queuedId ? reason : 'Предыдущий ответ завершился с ошибкой. Проверь переписку перед продолжением.';
        return [{ ...first, status: 'failed', error: message }, ...rest];
      });
      if (!locked) notify(reason, true);
    } finally {
      activeChatTurns.current.set(id, null);
      await steeringRequests.current.get(id);
      activeChatTurns.current.delete(id);
      composerSubmissions.current.delete(id);
      finishRequest(id);
      if (userSaved && linkedSheets.length) {
        setSpreadsheetRevisions(current => {
          const next = { ...current };
          for (const sheet of linkedSheets) next[sheet] = (current[sheet] ?? 0) + 1;
          return next;
        });
        refreshOpenSheets(linkedSheets);
      }
      if (completed) startQueued(id);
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
      await workspaceSwitchRef.current.flush(new Set(boardRef.current.edges.filter(edge => edge.target === id).map(edge => edge.source)));
      const { node, edges, frames, source, changedMarkdown } = await api('/chat/' + id + '/fork', 'POST', {});
      refreshLinkedFiles(changedMarkdown);
      if (source) mergeNode(source);
      mergeSyncedNodes(frames, baseline);
      mergeNode(node);
      if (edges.length) {
        persistedEdges.current = [...persistedEdges.current, ...edges];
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
    if (chatQueuesRef.current[id]?.length) return notify('Отправь или убери сообщения из очереди перед архивацией.', true);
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

  async function exportChat(id) {
    if (switchingCanvasRef.current) return;
    if (activeRequests.current.has(id)) {
      notify('Дождись завершения работы чата, чтобы сохранить переписку.', true);
      return;
    }
    activeRequests.current.add(id);
    setRunning(current => ({ ...current, [id]: { kind: 'export', status: 'Сохраняем переписку…' } }));
    try {
      await nodeWrites.current.get(id);
      const { path } = await api('/chat/' + encodeURIComponent(id) + '/export', 'POST', {});
      refreshNoteLinks();
      notify('Переписка сохранена в ' + path);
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

  function openInCodex(id) {
    api('/chat/' + encodeURIComponent(id) + '/open-codex', 'POST', {}).catch(error => notify(error.message, true));
  }

  async function seed() {
    if (seeding || visibleNodes.length) return;
    setSeeding(true);
    try {
      const { createExampleBoard } = await import('./example-board.js');
      const { changedMarkdown, ...example } = await createExampleBoard();
      persistedEdges.current = example.edges;
      setBoard(example);
      requestAnimationFrame(() => flow.fitView({ ...boardFitOptions(canvasFoot.current), duration: 260 }));
    } catch (error) {
      // If a file could not be created, show the successful writes in the tree.
      await refreshFolderContents(true);
      notify(error.message, true);
    } finally {
      setSeeding(false);
    }
  }

  const chatActions = useStableActions({
    open, openTab, openNote, openInCodex, send, stop, removeQueued, retryQueued, convert, exportChat, forkChat, editQuestion, rename,
    availableSources: id => visibleNodes.filter(node => node.id !== id && node.kind !== 'workspace'),
    attachSources: (target, ids) => addConnections(ids.map(source => ({ source, target }))),
    detachSource: (target, source) => saveEdges(boardRef.current.edges.filter(edge => edge.source !== source || edge.target !== target)),
    openSource: id => {
      const item = nodesById.get(id);
      if (item?.kind === 'chat' || canEditMarkdown(item) || isDocument(item)) openTab(id);
      else locateCard(id);
    },
    loadHistory: loadChatHistory,
    decideApproval: (id, requestId, decision) => respondToInteraction(id, 'approvals', 'approval', requestId, { decision }),
    answerQuestion: (id, requestId, answers) => respondToInteraction(id, 'questions', 'questions', requestId, { answers }),
  });
  const cardActions = useStableActions({
    saveSticky: (id, text) => saveStickyContent(id, 'text', text),
    renameFile: rename,
    openStickerPalette: (event, id) => openContextMenu(event, [id], { picker: true }),
    saveStickyTitle: (id, title) => saveStickyField(id, 'title', title),
    openMarkdown, openCanvasMarkdown, closeCanvasMarkdown, openNote, openPresentation,
    openCanvasSpreadsheet, closeCanvasSpreadsheet, openTab, openFolder: openNestedFolder,
    openWorkspaceLink, removeWorkspaceLink, reveal,
    resizeChat: id => setLargeChatId(current => current === id ? null : id),
    close: closeChat,
    showDetails: () => setDetailsOpen(value => !value),
    resize, resizeEnd,
  });
  const inspectorActions = useStableActions({
    ...removalActions,
    copyFolderPath,
    importPresentation: () => presentationPicker.current?.click(),
    closeNavigator: () => setNavigatorOpen(false),
    close: detailsOpen ? () => setDetailsOpen(false) : closeChat,
    open: id => {
      const item = nodesById.get(id);
      if (item?.kind === 'workspace') openWorkspaceLink(item);
      else if (item?.kind === 'chat' || isDocument(item)) openTab(id);
      else if (showGraph) openFromGraph(id);
      else open(id, true);
    },
    onOpenMarkdown: openMarkdown,
    onOpenFolder: openNestedFolder,
    onContextMenu: (event, id, createFolder) => openContextMenu(event, id ? [id] : [], { createFolder }),
    onNewFolder: newSidebarFolder,
    create: (kind, parent) => kind === 'sticky' ? addSticker(parent) : makeDialog(kind, parent),
    reveal, rename,
    reopen, openChat: openFolderChat, refresh: refreshFolderContents, openFromGraph,
  });
  const folder = useMemo(() => ({
    notes: linkedNotes, history: folderChats, openChat: inspectorActions.openChat, refresh: inspectorActions.refresh,
  }), [linkedNotes, folderChats, inspectorActions]);

  const { onChatShortcut } = useStableActions({ onChatShortcut: launchShortcut });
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
      if (placementModes.has(mode)) return placeAt(event, mode);
      closeChat();
      setEdgeId(null);
      setLinkStart(null);
      if (mode !== 'select' && mode !== 'pin') return;
      const point = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
      const folder = frameAt(point, targetsRef.current);
      if (mode === 'pin') {
        if (folder) pinFromCanvas(folder.id);
        return;
      }
      // React Flow clears its previous selection after the pane click callback.
      if (folder) queueMicrotask(() => setSelectedId(folder.id, true));
    },
    onDoubleClick: event => {
      if (mode !== 'select' || panning || !event.target.classList.contains('react-flow__pane')) return;
      // The pane receives clicks through the empty interior of folder frames.
      const point = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
      const folder = frameAt(point, targets);
      if (folder) openNestedFolder(folder.path);
      else makeDialog('chat', null, point);
    },
    onNodeClick: clickNode,
    onNodeContextMenu: (event, item) => nodeContextMenu(event, item.id),
    onSelectionContextMenu: (event, items) => openContextMenu(event, items.map(item => item.id)),
    onNodeDoubleClick: (event, item) => {
      if (mode !== 'select' || panning || event.target.closest?.(canvasEditors)) return;
      if (item.data.node.kind === 'markdown') openCanvasMarkdown(item.id);
      else if (canEditMarkdown(item.data.node)) openMarkdown(item.id);
      else if (item.type === 'chat') open(item.id);
      else if (item.type === 'workspace') openWorkspaceLink(item.data.node);
      else if (item.type === 'link') openTab(item.id);
      else if (item.type === 'folder') openNestedFolder(item.data.node.path);
      else if (isSpreadsheet(item.data.node)) openCanvasSpreadsheet(item.id);
      else if (isPresentation(item.data.node)) openPresentation(item.id);
      else if (item.type === 'file') reveal(item.id);
      else if (item.type === 'frame' && event.target.closest('.frame-heading, .canvas-title-badge')) {
        openNestedFolder(item.data.node.path);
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
    onEdgeDoubleClick: (_, item) => {
      if (panning || mode !== 'select') return;
      const edge = board.edges.find(edge => edge.id === item.id);
      if (edge) setDialog({ kind: 'edge', edge, from: nodesById.get(edge.source)?.title, to: nodesById.get(edge.target)?.title });
    },
    onConnect: connect,
    onConnectEnd: dropConnection,
    onReconnectStart: (_, edge) => { reconnecting.current = edge; },
    onReconnectEnd: () => { reconnecting.current = null; },
    onReconnect: reconnect,
    isValidConnection: ({ source, target }) => Boolean(source && target && source !== target),
    onPaneContextMenu: event => event.preventDefault(),
  });

  const stickerPickerId = contextMenu?.picker ? contextMenu.ids[0] : null;
  const previewsReady = !canvasFitPending && canvasVisible && !showGraph;
  const focusChat = inlineId && canvasFocused && !presentationId && restoredChat.current !== inlineId;
  const focusMarkdown = Boolean(canvasMarkdown && canvasFocused && !dialog && !presentationId);
  const focusSpreadsheet = Boolean(canvasSpreadsheet && canvasFocused && !dialog && !presentationId);
  const graphNodes = useMemo(() => rankedNodes.map(node => {
    const expanded = inlineId === node.id;
    const editingMarkdown = canvasMarkdown?.id === node.id;
    const editingSpreadsheet = canvasSpreadsheet?.id === node.id;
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
      dragHandle: node.kind === 'frame' ? '.frame-heading, .canvas-title-badge' : mediaKinds.has(node.kind)
        ? '.media-node-heading, .canvas-title-badge' : expanded ? '.chat-card-heading, .canvas-title-badge' : undefined,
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
        spreadsheetRevision: spreadsheetRevisions[node.id] ?? 0,
        editingMarkdown,
        focusMarkdown: editingMarkdown && focusMarkdown,
        presentationRevision,
        editingSpreadsheet,
        focusSpreadsheet: editingSpreadsheet && focusSpreadsheet,
        spreadsheetCell: editingSpreadsheet ? spreadsheetEdit?.cell : undefined,
        overviewHeading: overviewHeadings.get(node.id),
        previewsReady,
        focusSticker: node.id === newSticker && node.id === selectedId,
        target: node.id === targetId,
        linkStart: linkStart === node.id,
        placing: mode !== 'select' || panning || selection.size > 1,
        expanded,
        autoFocus: expanded && focusChat,
        narrow: editorWidth < 390,
        large: expanded && largeEditor,
      },
    };
  }), [rankedNodes, inlineId, editorWidth, editorHeight, selection, mode, panning, childCounts,
    cardActions, chatActions, contextByChat, stickerPickerId, workspaces, markdownRevisions, spreadsheetRevisions, overviewHeadings,
    presentationRevision, canvasMarkdown?.id, focusMarkdown, canvasSpreadsheet?.id, spreadsheetEdit?.cell, focusSpreadsheet,
    previewsReady, newSticker, selectedId, targetId, linkStart,
    largeEditor, focusChat]);

  const graphEdges = useMemo(() => board.edges.map(edge => {
    const isContext = contextByChat.get(edge.target)?.some(source => source.id === edge.source);
    const tint = canvasStroke(edge.color);
    const stroke = tint ?? (isContext || edge.id === edgeId ? 'var(--accent)' : 'var(--canvas-edge)');
    return {
      ...edgeOptions, ...edge,
      sourceHandle: handleSide(edge.sourceHandle, 'right'),
      targetHandle: handleSide(edge.targetHandle, 'left'),
      selected: edge.id === edgeId,
      style: { stroke, strokeWidth: edge.id === edgeId ? 3 : isContext || tint ? 2 : 1.8 },
      markerEnd: { ...edgeOptions.markerEnd, color: stroke },
      ...(isContext || edge.label ? {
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
        {tools.map(({ id, Icon, key, label, title }) => {
          return (
            <button type="button" key={id} title={title ?? (key ? `${label} (${key})` : label)} aria-label={label}
              aria-keyshortcuts={key} aria-pressed={mode === id && placementSlot === null}
              disabled={seeding}
              onClick={event => {
                if (id === 'spreadsheet') setDialog({ kind: 'spreadsheet' });
                else if (id === 'web-link') {
                  const point = canvasInsertionPoint();
                  makeDialog('link', frameAt(point, targetsRef.current), point);
                }
                else if (id === 'markdown' && event.shiftKey) openMarkdownPicker();
                else if (id === 'pin') activatePinTool();
                else changeMode(mode === id && placementSlot === null ? 'select' : id);
              }}>
              <Icon size={20} strokeWidth={1.8} aria-hidden="true" /><span>{label}</span>
              {key && <span className="tool-key" aria-hidden="true">{key}</span>}
            </button>
          );
        })}
      </nav>
      <ChatShortcuts slots={chatSlots} nodes={nodesById} onLaunch={onChatShortcut} active={placementSlot}
        busy={launchingSlot} disabled={seeding} />
      <div className="canvas-controls">
        {edgeId && <button className="button outline" type="button" onClick={() => {
          saveEdges(board.edges.filter(edge => edge.id !== edgeId));
          setEdgeId(null);
        }}>Удалить связь</button>}
        <ZoomControls drawingRef={drawingRef} graph={showGraph} canvasFoot={canvasFoot} navigation={navigation} changeNavigation={setNavigation}
          minimap={minimap} toggleMinimap={() => setMinimap(value => !value)} />
      </div>
    </div>
  );

  const canvasView = (
    <main className="work-area">
      <Inspector key={board.root} board={board} title={boardTitle} node={inspectorNode} run={running[selectedId]}
        visible={inspectorVisible} {...inspectorActions} openInCodex={chatActions.openInCodex} folder={folder} writerLocked={writerLocked}
        previousFolder={backFolder} onBack={goBackToFolder} backDisabled={switchingCanvas} />
      <section ref={canvas} className={`canvas-panel mode-${mode}${panning ? ' canvas-panning' : ''}${inlineId && compactCanvas ? ' canvas-writing' : ''}`}
        aria-label="Канвас" data-ready="true" onKeyDownCapture={canvasContextKey}
        onPointerMove={event => {
          canvasPointer.current = event.target.closest('.board-flow') ? { x: event.clientX, y: event.clientY } : null;
        }}
        onPointerLeave={() => { canvasPointer.current = null; }}
        onDragOver={event => {
          if (!dialog && !event.target.closest?.(canvasEditors)
            && Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
        }}
        onDrop={event => {
          if (dialog || event.target.closest?.(canvasEditors) || !event.dataTransfer.files.length) return;
          event.preventDefault();
          const files = Array.from(event.dataTransfer.files).filter(canvasFileKind);
          if (files.length) addFiles(files, showGraph ? canvasInsertionPoint()
            : flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
        }}>
        <ThemeScene theme={appearance.theme.id} paused={appearance.paused || appearance.reduced}
          visible={canvasVisible && !showGraph} footer={canvasFoot} />
        <input ref={presentationPicker} type="file" accept={presentationFormats.join(',')} multiple hidden
          onChange={event => {
            importPresentations(event.target.files);
            event.target.value = '';
          }} />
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
            {...viewport}
            colorMode="dark" edges={graphEdges} nodeTypes={nodeTypes} defaultEdgeOptions={edgeOptions}
            connectionMode={ConnectionMode.Loose} connectionRadius={26} connectOnClick={false}
            connectionLineStyle={{ stroke: 'var(--accent)', strokeWidth: 2, strokeDasharray: '6 4' }}
            minZoom={0.05} maxZoom={2.25} panOnDrag={panning ? true : [1, 2]}
            selectionOnDrag={mode === 'select' && !panning} selectionMode={SelectionMode.Full}
            selectionKeyCode={null} multiSelectionKeyCode="Shift" panActivationKeyCode={null}
            elementsSelectable={mode === 'select' && !panning} nodesConnectable={!panning && (mode === 'select' || mode === 'link')}
            panOnScroll={navigation === 'trackpad'} zoomOnScroll={navigation === 'mouse'} zoomOnPinch={true}
            zoomActivationKeyCode={['Meta', 'Control']}
            zoomOnDoubleClick={false} selectNodesOnDrag={true} elevateNodesOnSelect={false}
            deleteKeyCode={null} proOptions={{ hideAttribution: true }}
            {...flowActions}>
            <CanvasTitleZoom />
            <Background gap={24} size={1.2} color="var(--canvas-grid)" />
            {mode === 'link' && linkStart && !panning && <ConnectionPreview source={linkStart} />}
            <DrawingLayer ref={drawingRef} initial={initialBoard.hasDrawing} autoFit={!viewport.defaultViewport} active={mode === 'draw'}
              panning={panning} focused={canvasFocused && !dialog} onClose={() => changeMode('select')} />
            {minimap && <MiniMap position="top-right" pannable zoomable style={{ width: 174, height: 116 }}
              nodeColor={node => canvasStroke(node.data.node.color) ?? 'var(--line-active)'}
              maskColor="color-mix(in srgb, var(--canvas) 80%, transparent)" nodeStrokeWidth={2} nodeBorderRadius={5} ariaLabel="Мини-карта доски" />}
          </ReactFlow>

        {mode === 'select' && !panning && !contextMenu && colorItems.length > 0 && (
          <SelectionColors key={edgeId ?? selectedIds.join(',')} items={colorItems} edgePoint={selectedEdge && edgePoint.current}
            onRemove={!selectedEdge && (colorItems.every(canHideCard) || colorItems.every(canDeleteCard)) ? () => requestRemoval(colorItems) : null}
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
              : folderChats.status === 'loading' ? 'Ищем чаты Codex в этой папке…' : 'Добавь заметку, нарисуй схему или начни чат с Codex.'}</p>
            <div>
              <button className="button primary" type="button" onClick={() => setNavigatorOpen(true)}><FolderOpen size={17} /> Содержимое папки</button>
              <button className="button outline" type="button" disabled={seeding} onClick={() => changeMode('frame')}><Plus size={17} /> Создать папку</button>
              {!board.nodes.length && linkedNotes.status === 'ready' && folderChats.status !== 'loading'
                && !linkedNotes.documents.length && !linkedNotes.folders?.length && !folderChats.chats.length && (
                <button className="button outline" type="button" disabled={seeding} onClick={seed}>{seeding ? 'Создаём…' : 'Создать пример'} <ArrowUpRight size={15} /></button>
              )}
            </div>
          </div>
        )}

        {toolHints[mode] && (
          <div className="placement-hint" role="status">
            {placementSlot !== null ? shortcutTitle(chatSlots[placementSlot]) + ' · Кликни на канвас, чтобы создать чат'
              : mode === 'link' && linkStart ? 'Выбери вторую карточку · в Markdown появится ссылка' : toolHints[mode]}
            {mode === 'markdown' && (
              <button type="button" onClick={openMarkdownPicker} title="Импортировать существующий файл Markdown">
                Импорт…
              </button>
            )}
            <kbd>Esc</kbd>
          </div>
        )}
        {showGraph ? (
          <ReactFlowProvider>
            <GraphView boardKey={board.root} nodes={noteGraph.nodes} edges={noteGraph.edges}
              loading={linkedNotes.status === 'loading'} onOpen={inspectorActions.openFromGraph} />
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
            backFolder={backFolder} backLabel={backLabel} onBack={goBackToFolder}
            onSwitch={selectFolder} onCreate={createFolder} onCloseFolder={() => selectFolder(null)}
            onAddWorkspaceLink={() => addWorkspaceLink()}
            onOpenFolder={openFolder}
            onOpenSubfolder={path => openFolder(path).catch(error => notify(error.message, true))}
            onTrashFolder={folder => setDialog({ kind: 'trash', folder, title: folder.title, path: folder.root })}
            listError={workspaceListError} onRetry={loadWorkspaces} />
        </div>
        <ThemeSwitcher {...appearance} />
        <div className="header-actions">
          <button type="button" className="button outline header-folder" onClick={() => reveal()}
            aria-label={`Открыть в ${fileManager}`} title={`Открыть в ${fileManager}`}><FolderOpen size={16} /> <span>Открыть в {fileManager}</span></button>
          <a className="button outline header-export" href={workspaceAPIPath('/canvas')} download
            aria-label="Экспорт .canvas" title="Экспорт .canvas"><ArrowDownToLine size={15} /> <span>Экспорт .canvas</span></a>
        </div>
      </header>

      <MarkdownEditor documents={markdownDocuments} activeIds={activeMarkdownIds}
        focusedId={canvasFocused ? canvasMarkdown?.id : focusedTab} retainedId={canvasMarkdownId} noteLinks={noteLinks}
        backlinksById={backlinksById} backlinksStatus={linkedNotes.status} onOpenBacklink={openMarkdown}
        savedDrafts={savedWorkspace?.markdown} workspaceSwitchRef={workspaceSwitchRef}
        onClose={tabId => dispatchWorkspace({ type: 'close', tabId })}
        onSaved={onMarkdownSaved}>
        {editor => (
          <ChatRunsContext.Provider value={chatRuns}>
            <ChatDraftsContext.Provider value={draftContext}>
              <WorkspacePanes workspace={workspace} dispatch={dispatchWorkspace} title={workspaceTitle}
                editor={{
                  ...editor,
                  renderDocument: id => canvasMarkdown?.id === id ? (
                    <div className="md-editor">
                      <div className="md-editor-load md-editor-placeholder">
                        <p>Заметка открыта на канвасе.</p>
                        <button className="button outline" type="button" onClick={() => openMarkdown(id)}>Редактировать во вкладке</button>
                      </div>
                    </div>
                  ) : editor.renderDocument(id),
                }}
                items={tabItems} running={running} writerLocked={writerLocked} onPick={pickTab} onOpenSite={openSite} canvasSpreadsheetId={canvasSpreadsheet?.id}
                floatingNodeIds={floatingNodeIds} onFloatingPin={toggleFloatingItem}
                canvas={<CanvasMarkdownEditorContext.Provider value={editor.renderDocument}>
                  {canvasView}
                </CanvasMarkdownEditorContext.Provider>}
                onChatShortcut={onChatShortcut} disabled={switchingCanvas}
                onSheetError={message => notify(message, true)}
                renderSpreadsheet={id => canvasSpreadsheet?.id === id ? (
                  <div className="spreadsheet-empty">
                    <Table2 size={26} aria-hidden="true" />
                    <p>Таблица открыта на канвасе.</p>
                    <button className="button outline" type="button" onClick={() => openTab(id)}>Редактировать во вкладке</button>
                  </div>
                ) : <Suspense fallback={<div className="spreadsheet-empty">Открываем таблицу…</div>}>
                  <SpreadsheetTab key={id} node={nodesById.get(id)} focused={focusedTab === id}
                    onLocate={() => {
                      const node = nodesById.get(id);
                      if (node.hidden) changeVisibility([node], false);
                      else locateCard(id);
                    }} />
                </Suspense>}
                renderPresentation={id => <PresentationTab key={id} node={nodesById.get(id)} revision={presentationRevision}
                  focused={focusedTab === id && !presentationId}
                  onLocate={() => {
                    const node = nodesById.get(id);
                    if (node.hidden) changeVisibility([node], false);
                    else locateCard(id);
                  }}
                  onExpand={() => openPresentation(id)} />}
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

      {presentationId && isPresentation(nodesById.get(presentationId)) && (
        <PresentationViewer node={nodesById.get(presentationId)} onClose={closePresentation} />
      )}
      {menuAvailable && (
        <CanvasContextMenu menu={contextMenu} nodes={contextNodes} reveal={reveal} openInCodex={chatActions.openInCodex} openFolder={openNestedFolder}
          edge={contextEdge} onColor={color => changeColor(contextNodes, contextEdge, color)}
          openPresentation={openPresentation} openTab={openTab} openBesideCanvas={openBesideCanvas} reopen={reopen}
          openWorkspaceLink={openWorkspaceLink} copyWorkspaceLink={copyWorkspaceLink} removeWorkspaceLink={removeWorkspaceLink}
          discuss={discuss} rename={inspectorActions.rename} exportChat={exportChat} {...removalActions} trashFolder={node => requestRemoval([node])}
          close={closeContextMenu} />
      )}
      {toast && (
        <div className={`toast${toast.error ? ' toast-error' : ''}`}
          role={toast.error ? 'alert' : 'status'}>
          {!toast.error && <Check size={17} />}<span>{toast.message}</span>
          <button className="icon-btn" type="button" aria-label="Закрыть уведомление" onClick={() => setToast(null)}><X size={15} /></button>
        </div>
      )}
      {dialog?.kind === 'shortcuts'
        ? <ChatShortcutSettings slots={chatSlots} nodes={nodesById} catalog={catalog} initial={dialog.initial}
          save={next => { updateShortcuts(next); setDialog(null); }} close={() => setDialog(null)} />
        : dialog?.kind === 'spreadsheet'
        ? <Suspense fallback={null}><SpreadsheetDialog pending={savingDialog}
          submit={addSpreadsheet} close={() => setDialog(null)} /></Suspense>
        : dialog?.kind === 'remove'
        ? <RemoveCardsDialog dialog={dialog} pending={savingDialog} edges={board.edges}
          submit={confirmRemoval}
          close={() => setDialog(null)} />
        : dialog?.kind === 'workspace'
        ? <WorkspaceLinkDialog dialog={dialog} workspaces={workspaces} pending={savingDialog}
          submit={submitWorkspaceLink} close={() => setDialog(null)} />
        : dialog && <NameDialog dialog={dialog} pending={savingDialog} submit={submitTitle} close={() => setDialog(null)} />}
    </div>
  );
}
