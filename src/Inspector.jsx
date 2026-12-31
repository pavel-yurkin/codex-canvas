import { isSpreadsheet } from './spreadsheets.js';
import { isPresentation } from './presentations.js';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArchiveRestore, ArrowLeft, ArrowUpRight, ChevronRight, Copy, EyeOff, File, FileText, Folder, Globe,
  FolderOpen, Image, LayoutDashboard, LockKeyhole, MessageSquare, Pencil, Plus, Presentation, Table2, RefreshCw, StickyNote, X } from 'lucide-react';
import { CardRemovalActions, isContextMenuKey } from './CanvasContextMenu.jsx';
import { OpenCodexLink } from './ChatPanel.jsx';
import { canDeleteCard, isRemovalKey } from './canvas-removal.js';
import { canvasStroke } from './canvas-colors.js';
import { canRenameMarkdownFile } from './board.js';
import { fileManager } from './platform.js';
import { readViewState, saveViewState, trackPosition } from './view-state.js';

const nodeDetails = {
  workspace: { Icon: LayoutDashboard, label: 'Доска' },
  link: { Icon: Globe, label: 'Веб-ссылка' },
  frame: { Icon: Folder, label: 'Папка' },
  folder: { Icon: Folder, label: 'Папка' },
  file: { Icon: File, label: 'Файл' },
  chat: { Icon: MessageSquare, label: 'Чат Codex' },
  archive: { Icon: FileText, label: 'Архив' },
  artifact: { Icon: FileText, label: 'Markdown-артефакт' },
  sticky: { Icon: StickyNote, label: 'Стикер' },
  markdown: { Icon: FileText, label: 'Markdown' },
  image: { Icon: Image, label: 'Изображение' },
};

function detailsFor(node) {
  if (isSpreadsheet(node)) return { Icon: Table2, label: 'Таблица' };
  if (isPresentation(node)) return { Icon: Presentation, label: 'Презентация' };
  return nodeDetails[node.archived ? node.artifactPath ? 'artifact' : 'archive' : node.kind] ?? nodeDetails.file;
}

const isFolder = node => node.kind === 'frame' || node.kind === 'folder';

function folderTreeKey(root) {
  return 'codex-canvas-collapsed-folders:' + root;
}

function readCollapsedFolders(root) {
  try {
    const saved = root && JSON.parse(localStorage.getItem(folderTreeKey(root)));
    if (Array.isArray(saved)) return new Set(saved.filter(id => typeof id === 'string'));
  } catch {
    // The tree is still usable if browser storage is unavailable.
  }
  return new Set();
}

function Tree({ parentId, level = 0, ...tree }) {
  const { childrenByParent, isExpanded, setExpanded, selectedId, open, onOpenMarkdown, onContextMenu,
    onOpenFolder, openThread, openingThread, onVisibility, onRemove } = tree;
  return (childrenByParent.get(parentId) ?? []).map(node => {
    const { Icon } = detailsFor(node);
    const locked = tree.writerLocked?.has(node.id);
    const markdown = node.kind === 'markdown' || (node.archived && node.artifactPath);
    const hasChildren = isFolder(node) && childrenByParent.has(node.id);
    const expanded = hasChildren && isExpanded(node.id);
    const branchId = 'folder-children-' + node.id;
    const label = `${expanded ? 'Свернуть' : 'Развернуть'} папку «${node.title}»`;
    const boardContext = !node.folderOnly && !node.historyOnly && !node.vaultNote ? onContextMenu : null;
    const restoreLabel = `Вернуть «${node.title}» на канвас`;
    const restoreOnClick = node.hidden && !markdown && !isSpreadsheet(node) && !isPresentation(node) && node.kind !== 'chat';
    const rowEvents = {
      onContextMenu: boardContext && (event => boardContext(event, node)),
      onKeyDown(event) {
        if (boardContext && isRemovalKey(event) && (!node.hidden || canDeleteCard(node))) {
          event.preventDefault();
          event.stopPropagation();
          onRemove([node]);
        } else if (isContextMenuKey(event)) boardContext?.(event, node);
        else if (hasChildren && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
          event.preventDefault();
          setExpanded(node.id, event.key === 'ArrowRight');
        }
      },
    };
    return (
      <div key={node.id} style={{ '--tree-indent': level * 17 + 'px' }}>
        <div className={`tree-row${selectedId === node.id ? ' current' : ''}`} data-hidden={node.hidden}>
          {hasChildren ? (
            <button type="button" className="tree-disclosure" aria-label={label} title={label}
              aria-expanded={expanded} aria-controls={branchId} onClick={() => setExpanded(node.id, !expanded)} {...rowEvents}>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          ) : <span className="tree-indent" aria-hidden="true" />}
          {node.folderOnly && !hasChildren
            ? <span className="tree-entry" title={node.path}><Icon size={15} aria-hidden="true" /><span>{node.title}</span></span>
            : <button type="button" className="tree-entry" id={'tree-entry-' + node.id}
              title={restoreOnClick ? restoreLabel : locked ? node.title + ' · Открыт в Codex' : node.path ?? node.title}
              disabled={node.historyOnly && Boolean(openingThread)} onClick={() => {
              if (markdown) onOpenMarkdown(node.id);
              else if (restoreOnClick) onVisibility([node], false);
              else if (node.historyOnly) openThread(node.threadId);
              else if (node.folderOnly) setExpanded(node.id, !expanded);
              else if (open) open(node.id);
              else setExpanded(node.id, !expanded);
            }} {...rowEvents}>
              {locked ? <LockKeyhole size={15} className="writer-lock-icon" aria-label="Чат открыт в Codex" />
                : <Icon size={15} strokeWidth={1.8} style={{ color: canvasStroke(node.color) }} aria-hidden="true" />}
              <span>{node.historyOnly && openingThread === node.threadId ? 'Открываем чат…' : node.title}</span>
            </button>}
          {node.hidden && (
            <button type="button" className="tree-open-folder" title="Вернуть на канвас"
              aria-label={restoreLabel} onClick={() => onVisibility([node], false)}>
              <EyeOff size={15} aria-hidden="true" />
            </button>
          )}
          {isFolder(node) && node.path && onOpenFolder && (
            <button type="button" className="tree-open-folder" title="Открыть папку в Orbiwise"
              aria-label={`Открыть папку «${node.title}»`} onClick={() => onOpenFolder(node.path)}>
              <ArrowUpRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
        {hasChildren && (
          <div id={branchId} className="tree-branch" hidden={!expanded}>
            {expanded && <Tree {...tree} parentId={node.id} level={level + 1} />}
          </div>
        )}
      </div>
    );
  });
}

function FolderNavigator({ board, notes, history, openChat, refresh, ...tree }) {
  const [expanded, setExpandedFolders] = useState(() => {
    const saved = readViewState('tree', 'expanded');
    return new Set(Array.isArray(saved) ? saved.filter(id => typeof id === 'string') : []);
  });
  useEffect(() => {
    saveViewState('tree', 'expanded', expanded.size ? [...expanded] : null);
  }, [expanded]);
  const [opening, setOpening] = useState(null);
  const childrenByParent = useMemo(() => {
    const relativePath = value => board.root.startsWith('/') ? value : value.replaceAll('\\', '/');
    const normalize = value => relativePath(value).normalize('NFC');
    const parentPath = path => path.split('/').slice(0, -1).join('/');
    const canvasNodes = new Map(board.nodes.map(node => [node.id, node]));
    const canvasFolders = new Map(board.nodes.filter(node => isFolder(node) && node.path)
      .map(node => [normalize(node.path), node]));
    const knownFolders = new Map();
    const children = new Map();
    function add(parentId, entry) {
      if (!children.has(parentId)) children.set(parentId, []);
      children.get(parentId).push(entry);
    }
    function ensureFolder(path) {
      if (!path) return null;
      const key = normalize(path);
      if (knownFolders.has(key)) return knownFolders.get(key);
      const actualPath = relativePath(path);
      const node = canvasFolders.get(key) ?? {
        id: 'folder:' + encodeURIComponent(key), kind: 'frame', path: actualPath,
        title: actualPath.split('/').at(-1), folderOnly: true,
      };
      const parentId = ensureFolder(parentPath(actualPath));
      knownFolders.set(key, node.id);
      add(parentId, node);
      return node.id;
    }

    for (const path of notes.folders ?? []) ensureFolder(path);
    for (const node of canvasFolders.values()) ensureFolder(node.path);
    for (const node of board.nodes) {
      if (isFolder(node)) continue;
      const folder = node.workingDirectory ?? canvasNodes.get(node.parentId)?.path
        ?? parentPath(relativePath(node.artifactPath ?? node.path ?? ''));
      add(ensureFolder(folder), node);
    }
    const canvasFilePaths = new Set(board.nodes.flatMap(node => [node.path, node.artifactPath].filter(Boolean).map(normalize)));
    for (const document of notes.documents ?? []) {
      if (!canvasNodes.has(document.id) && !canvasFilePaths.has(normalize(document.path))) {
        add(ensureFolder(parentPath(relativePath(document.path))), { ...document, vaultNote: true });
      }
    }
    const canvasThreadIds = new Set(board.nodes.filter(node => node.kind === 'chat').map(node => node.threadId));
    for (const chat of history.chats) {
      if (!canvasThreadIds.has(chat.id)) add(ensureFolder(chat.folder), {
        id: 'thread:' + chat.id, kind: 'chat', title: chat.title, threadId: chat.id, historyOnly: true,
      });
    }
    for (const items of children.values()) items.sort((a, b) =>
      Number(isFolder(b)) - Number(isFolder(a)) || a.title.localeCompare(b.title, 'ru'));
    return children;
  }, [board.nodes, board.root, notes.folders, notes.documents, history.chats]);

  function isExpanded(id) {
    return id.startsWith('folder:') ? expanded.has(id) : tree.isExpanded(id);
  }

  function setExpanded(id, value) {
    if (!id.startsWith('folder:')) {
      tree.setExpanded(id, value);
      return;
    }
    setExpandedFolders(current => {
      const next = new Set(current);
      if (value) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function openThread(id) {
    setOpening(id);
    try {
      await openChat(id);
    } finally {
      setOpening(null);
    }
  }

  return (
    <>
      <section className="project-section" aria-label="Содержимое папки">
        <div className="project-section-heading">
          <h3>Содержимое папки</h3>
          <button type="button" className="icon-btn" title="Обновить содержимое папки" aria-label="Обновить содержимое папки"
            disabled={notes.status === 'loading' || history.status === 'loading'} onClick={refresh}><RefreshCw size={14} /></button>
        </div>
        {childrenByParent.has(null)
          ? <Tree {...tree} parentId={null} childrenByParent={childrenByParent}
              isExpanded={isExpanded} setExpanded={setExpanded} openThread={openThread} openingThread={opening} />
          : notes.status === 'ready' && history.status === 'ready' && <p className="side-note">Папок, заметок и чатов пока нет.</p>}
        {notes.status === 'loading' && <p className="side-note" role="status">Читаем папку…</p>}
        {notes.status === 'error' && <p className="side-note" role="status">Не удалось прочитать папку.</p>}
        {history.status === 'loading' && <p className="side-note" role="status">Ищем чаты…</p>}
        {history.status === 'error' && <p className="side-note" title={history.error} role="status">Не удалось загрузить чаты.</p>}
      </section>
    </>
  );
}

export default memo(function Inspector({ board, title, node, run, visible, close, closeNavigator, open,
  onOpenMarkdown, onContextMenu, onOpenFolder, onNewFolder, onVisibility, onRemove, create, reveal, openInCodex, rename, reopen,
  folder, copyFolderPath, importPresentation, previousFolder, onBack, backDisabled, writerLocked }) {
  const [collapsed, setCollapsed] = useState(() => readCollapsedFolders(board.root));
  const navigator = useRef(null);
  const treeReady = !node && folder.notes.status !== 'loading' && folder.history.status !== 'loading';
  useLayoutEffect(() => {
    const panel = navigator.current;
    if (!panel || !treeReady) return;
    const saved = readViewState('tree', 'scroll');
    if (Number.isFinite(saved)) panel.scrollTop = saved;
    return trackPosition(panel, 'tree', 'scroll', () => panel.scrollTop || null);
  }, [treeReady]);
  const createdFolder = useRef(null);
  useEffect(() => {
    if (!createdFolder.current) return;
    document.getElementById('tree-entry-' + createdFolder.current)?.focus();
    createdFolder.current = null;
  }, [board.nodes, collapsed]);

  const childrenByParent = useMemo(() => {
    const indexed = new Map();
    for (const item of board.nodes) {
      if (!indexed.has(item.parentId)) indexed.set(item.parentId, []);
      indexed.get(item.parentId).push(item);
    }
    return indexed;
  }, [board.nodes]);
  useEffect(() => {
    if (!board.root) return;
    try {
      localStorage.setItem(folderTreeKey(board.root), JSON.stringify([...collapsed]));
    } catch {
      // The tree retains its state until the window closes.
    }
  }, [board.root, collapsed]);

  function setExpanded(id, expanded) {
    setCollapsed(previous => {
      if (previous.has(id) === !expanded) return previous;
      const next = new Set(previous);
      if (expanded) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function newFolderAction(parentId) {
    return () => onNewFolder(parentId, item => {
      createdFolder.current = item.id;
      if (parentId) setExpanded(parentId, true);
    });
  }

  function folderArea(parentId) {
    function showMenu(event) {
      if (event.target.closest('.tree-row, button, a, input, textarea, select, [contenteditable]')) return;
      onContextMenu(event, null, newFolderAction(parentId));
    }
    return {
      tabIndex: 0,
      onContextMenu: showMenu,
      onKeyDown: event => { if (isContextMenuKey(event)) showMenu(event); },
    };
  }

  const tree = { childrenByParent, writerLocked, isExpanded: id => !collapsed.has(id), setExpanded, open, onOpenMarkdown,
    onContextMenu: (event, item) => onContextMenu(event, item.id, item.kind === 'frame' ? newFolderAction(item.id) : undefined),
    onOpenFolder, onVisibility, onRemove };
  const { Icon, label } = node ? detailsFor(node) : {};
  const markdownRename = canRenameMarkdownFile(node);
  const artifact = node?.archived && node.artifactPath;
  const filePath = artifact || node?.path;
  const backLabel = previousFolder && `Назад: ${previousFolder.title}`;
  return (
    <aside id="canvas-inspector" className={`inspector${visible ? ' inspector-visible' : ''}`}
      aria-label={node ? node.title : 'Папки и карточки'}>
      <header className="navigator-head">
        {previousFolder && (
          <button type="button" className="icon-btn" title={backLabel} aria-label={backLabel}
            onClick={onBack} disabled={backDisabled}>
            <ArrowLeft size={17} aria-hidden="true" />
          </button>
        )}
        <h2 className="navigator-breadcrumb">
          <Folder size={15} aria-hidden="true" /><strong>{title}</strong>
        </h2>
        <button type="button" className="icon-btn" title="Импортировать презентацию" aria-label="Импортировать презентацию" onClick={importPresentation}>
          <Presentation size={17} />
        </button>
        <button type="button" className="icon-btn" title={`Показать папку в ${fileManager}`} aria-label={`Показать папку в ${fileManager}`} onClick={() => reveal()}>
          <FolderOpen size={17} />
        </button>
        {!node && (
          <button type="button" className="icon-btn navigator-close" title="Закрыть панель"
            aria-label="Закрыть панель папок" onClick={closeNavigator}><X size={17} /></button>
        )}
      </header>
      {node ? (
        <>
          <div className="inspect-head">
            <div className="inspect-type">
              <span><Icon size={16} /></span>
              {label}
            </div>
            <button type="button" className="icon-btn" title="Закрыть" aria-label="Закрыть карточку" onClick={close}><X size={17} /></button>
          </div>
          <div className="inspect-title">
            <h2>{node.title}</h2>
            {(markdownRename || ((!node.imported || node.kind === 'chat') && !['folder', 'file', 'markdown'].includes(node.kind))) && (
              <button type="button" className="icon-btn" title={markdownRename ? 'Переименовать файл' : 'Переименовать'}
                aria-label={markdownRename ? 'Переименовать файл' : 'Переименовать'} onClick={() => rename(node)}><Pencil size={14} /></button>
            )}
          </div>
          {filePath && <button type="button" className="path-link" title={filePath} onClick={() => reveal(node.id)}>
            {isFolder(node) ? <FolderOpen size={15} /> : <Icon size={15} />}
            <span>{filePath}</span><ArrowUpRight size={13} />
          </button>}
          {isFolder(node) ? (
            <div className="frame-inspector" {...(node.kind === 'frame' && folderArea(node.id))}>
              <div className="frame-actions">
                <button type="button" className="button primary" onClick={() => onOpenFolder(node.path)}><FolderOpen size={16} /> Открыть папку</button>
                {node.kind === 'frame' && <>
                  <button className="button outline" type="button" onClick={() => create('chat', node)}><Plus size={16} /> Чат</button>
                  <button className="button outline" type="button" onClick={() => create('frame', node)}><Plus size={16} /> Папка</button>
                  <button className="button outline" type="button" onClick={() => create('sticky', node)}><Plus size={16} /> Стикер</button>
                </>}
              </div>
              {node.kind === 'frame' && <><h3>В этой папке</h3>
              {childrenByParent.has(node.id)
                ? <Tree {...tree} parentId={node.id} />
                : <p className="side-note">Перетащи сюда карточку или файл.</p>}</>}
            </div>
          ) : (
            <>
              {(node.archived || node.threadId) && <div className="chat-actions">
                {node.archived && (
                  <button type="button" className="button outline" disabled={Boolean(run)} onClick={() => reopen(node)}>
                    <ArchiveRestore size={15} /> Вернуть в работу
                  </button>
                )}
                {artifact && node.path ? (
                  <button type="button" className="button outline" title={node.path} onClick={() => reveal(node.id, false)}>
                    <FileText size={15} /> Переписка
                  </button>
                ) : (
                  <OpenCodexLink node={node} openInCodex={openInCodex} className="button outline" aria-label="Открыть в Codex"
                    data-writer-locked={writerLocked?.has(node.id) || undefined}>
                    <ArrowUpRight size={15} aria-hidden="true" /> {writerLocked?.has(node.id) ? 'Открыть в Codex' : 'Codex'}
                  </OpenCodexLink>
                )}
              </div>}
              <CardRemovalActions nodes={[node]} onVisibility={onVisibility} onRemove={onRemove} />
              <div className="frame-inspector" {...folderArea(node.parentId)}>
                <h3>В этой папке</h3>
                <Tree {...tree} parentId={node.parentId} selectedId={node.id} />
              </div>
            </>
          )}
        </>
      ) : (
        <div ref={navigator} className="navigator-body" {...folderArea(null)}>
          <div className="root-folder">
            <button type="button" className="root-folder-reveal" title={board.root} onClick={() => reveal()}>
              <span className="root-folder-icon"><FolderOpen size={19} strokeWidth={1.7} aria-hidden="true" /></span>
              <span><strong>{board.root?.split(/[\\/]/).filter(Boolean).at(-1) || 'Рабочая папка'}</strong><small>Показать в {fileManager}</small></span>
              <ArrowUpRight size={15} aria-hidden="true" />
            </button>
            <button type="button" className="icon-btn root-folder-copy" title="Скопировать полный путь папки"
              aria-label="Скопировать полный путь папки" onClick={copyFolderPath}>
              <Copy size={15} aria-hidden="true" />
            </button>
          </div>
          <FolderNavigator {...tree} {...folder} board={board} />
        </div>
      )}
    </aside>
  );
});
