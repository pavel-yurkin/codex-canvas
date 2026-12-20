import { useEffect, useMemo, useState } from 'react';
import { ArchiveRestore, ArrowUpRight, ChevronRight, FileText, Folder,
  FolderOpen, Image, MessageSquare, Pencil, Plus, StickyNote, X } from 'lucide-react';
import { isContextMenuKey } from './CanvasContextMenu.jsx';

const nodeDetails = {
  frame: { Icon: Folder, label: 'Рамка' },
  chat: { Icon: MessageSquare, label: 'Чат Codex' },
  archive: { Icon: FileText, label: 'Архив' },
  artifact: { Icon: FileText, label: 'Markdown-артефакт' },
  sticky: { Icon: StickyNote, label: 'Стикер' },
  markdown: { Icon: FileText, label: 'Markdown' },
  image: { Icon: Image, label: 'Изображение' },
};

function detailsFor(node) {
  return nodeDetails[node.archived ? node.artifactPath ? 'artifact' : 'archive' : node.kind];
}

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
  const { childrenByParent, collapsed, setExpanded, selectedId, open, onOpenMarkdown, onContextMenu } = tree;
  return (childrenByParent.get(parentId) ?? []).map(node => {
    const { Icon } = detailsFor(node);
    const markdown = node.kind === 'markdown' || (node.archived && node.artifactPath);
    const hasChildren = node.kind === 'frame' && childrenByParent.has(node.id);
    const expanded = hasChildren && !collapsed.has(node.id);
    const branchId = 'folder-children-' + node.id;
    const label = `${expanded ? 'Свернуть' : 'Развернуть'} папку «${node.title}»`;
    const rowEvents = {
      onContextMenu: event => onContextMenu(event, node.id),
      onKeyDown(event) {
        if (isContextMenuKey(event)) onContextMenu(event, node.id);
        else if (hasChildren && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
          event.preventDefault();
          setExpanded(node.id, event.key === 'ArrowRight');
        }
      },
    };
    return (
      <div key={node.id}>
        <div className={`tree-row${selectedId === node.id ? ' current' : ''}`}
          style={{ paddingInlineStart: 3 + level * 17 }}>
          {hasChildren ? (
            <button type="button" className="tree-disclosure" aria-label={label} title={label}
              aria-expanded={expanded} aria-controls={branchId} onClick={() => setExpanded(node.id, !expanded)} {...rowEvents}>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          ) : <span className="tree-indent" aria-hidden="true" />}
          <button type="button" className="tree-entry"
            onClick={() => markdown ? onOpenMarkdown(node.id) : open(node.id)} {...rowEvents}>
            <Icon size={15} strokeWidth={1.8} aria-hidden="true" />
            <span>{node.title}</span>
          </button>
        </div>
        {hasChildren && (
          <div id={branchId} hidden={!expanded}>
            {expanded && <Tree {...tree} parentId={node.id} level={level + 1} />}
          </div>
        )}
      </div>
    );
  });
}

export default function Inspector({ board, title, node, run, visible, close, closeNavigator, open,
  onOpenMarkdown, onContextMenu, create, reveal, rename, reopen }) {
  const [collapsed, setCollapsed] = useState(() => readCollapsedFolders(board.root));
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

  const tree = { childrenByParent, collapsed, setExpanded, open, onOpenMarkdown, onContextMenu };
  const { Icon, label } = node ? detailsFor(node) : {};
  const artifact = node?.archived && node.artifactPath;
  const filePath = artifact || node?.path;
  return (
    <aside id="canvas-inspector" className={`inspector${visible ? ' inspector-visible' : ''}`}
      aria-label={node ? node.title : 'Папки и карточки'}>
      <header className="navigator-head">
        <h2 className="navigator-breadcrumb">
          <span>Канвас</span><ChevronRight size={13} aria-hidden="true" /><strong>{title}</strong>
        </h2>
        <button type="button" className="icon-btn" title="Открыть папку доски" aria-label="Открыть папку доски" onClick={() => reveal()}>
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
            <button type="button" className="icon-btn" title="Переименовать" aria-label="Переименовать" onClick={() => rename(node)}><Pencil size={14} /></button>
          </div>
          <button type="button" className="path-link" title={filePath} onClick={() => reveal(node.id)}>
            {node.kind === 'frame' ? <FolderOpen size={15} /> : <Icon size={15} />}
            <span>{filePath}</span><ArrowUpRight size={13} />
          </button>
          {node.kind === 'frame' ? (
            <div className="frame-inspector">
              <div className="frame-actions">
                <button className="button primary" type="button" onClick={() => create('chat', node)}><Plus size={16} /> Чат</button>
                <button className="button outline" type="button" onClick={() => create('frame', node)}><Plus size={16} /> Рамка</button>
                <button className="button outline" type="button" onClick={() => create('sticky', node)}><Plus size={16} /> Стикер</button>
              </div>
              <h3>Внутри рамки</h3>
              {childrenByParent.has(node.id)
                ? <Tree {...tree} parentId={node.id} />
                : <p className="side-note">Перетащи сюда карточку или файл.</p>}
            </div>
          ) : (
            <>
              {(node.archived || node.threadId) && <div className="chat-actions">
                {node.archived && (
                  <button type="button" className="button outline" disabled={Boolean(run)} onClick={() => reopen(node)}>
                    <ArchiveRestore size={15} /> Вернуть в работу
                  </button>
                )}
                {artifact ? (
                  <button type="button" className="button outline" title={node.path} onClick={() => reveal(node.id, false)}>
                    <FileText size={15} /> Переписка
                  </button>
                ) : node.threadId && (
                  <a className="button outline" href={'codex://threads/' + encodeURIComponent(node.threadId)}>
                    <ArrowUpRight size={15} /> Codex
                  </a>
                )}
              </div>}
              <div className="frame-inspector">
                <h3>В этой папке</h3>
                <Tree {...tree} parentId={node.parentId} selectedId={node.id} />
              </div>
            </>
          )}
        </>
      ) : (
        <div className="navigator-body">
          <button className="root-folder" title={board.root} onClick={() => reveal()} type="button">
            <span className="root-folder-icon"><FolderOpen size={19} strokeWidth={1.7} /></span>
            <span><strong>{board.root?.split(/[\\/]/).filter(Boolean).at(-1) || 'Рабочая папка'}</strong><small>Папка этой доски</small></span>
            <ArrowUpRight size={15} />
          </button>
          {childrenByParent.has(null)
            ? <div className="tree"><Tree {...tree} parentId={null} /></div>
            : <p className="side-note">Создай рамку на канвасе, чтобы добавить папку.</p>}
        </div>
      )}
    </aside>
  );
}
