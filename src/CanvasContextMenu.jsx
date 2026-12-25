import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ArchiveRestore, ArrowUpRight, Columns2, Copy, FolderOpen, PanelsTopLeft, Trash2, Unlink2 } from 'lucide-react';
import './canvas-menu.css';

const margin = 8;

export function hasCanvasDestination(node) {
  return Boolean(node && (node.kind === 'workspace' || node.path || (node.archived && node.artifactPath) || (node.kind === 'chat' && node.threadId)));
}

export function isContextMenuKey(event) {
  return event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
}

export default function CanvasContextMenu({ menu, nodes, reveal, openFolder, trashFolder, openTab, openBesideCanvas, reopen,
  openWorkspaceLink, copyWorkspaceLink, removeWorkspaceLink, close }) {
  const menuRef = useRef(null);
  const grouped = nodes.length > 1;

  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!element) return;
    const position = () => {
      const { offsetWidth, offsetHeight } = element;
      element.style.left = `${Math.max(margin, Math.min(menu.x, window.innerWidth - offsetWidth - margin))}px`;
      element.style.top = `${Math.max(margin, Math.min(menu.y, window.innerHeight - offsetHeight - margin))}px`;
    };
    const dismissOutside = event => {
      if (!element.contains(event.target)) close();
    };
    position();
    element.querySelector('[role="menuitem"]')?.focus({ preventScroll: true });
    document.addEventListener('pointerdown', dismissOutside, true);
    window.addEventListener('resize', position);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside, true);
      window.removeEventListener('resize', position);
    };
  }, [menu, close]);

  function navigate(event) {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      menu.anchor.focus({ preventScroll: true });
      close();
      return;
    }

    const actions = [...menuRef.current.querySelectorAll('[role="menuitem"]')];
    const index = actions.indexOf(document.activeElement);
    let target;
    if (event.key === 'ArrowDown') target = actions[(index + 1) % actions.length];
    if (event.key === 'ArrowUp') target = actions[(index > 0 ? index : actions.length) - 1];
    if (event.key === 'Home') target = actions[0];
    if (event.key === 'End') target = actions.at(-1);
    if (target) {
      event.preventDefault();
      target.focus({ preventScroll: true });
    }
  }

  return createPortal(
    <div ref={menuRef} className="canvas-context-menu" role="menu"
      aria-label={grouped ? 'Элементы связи' : nodes[0]?.title}
      onContextMenu={event => event.preventDefault()}
      onKeyDown={navigate}
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close();
      }}>
      {nodes.map(node => (
        <div key={node.id} className="canvas-context-menu-group" role="group" aria-label={grouped ? node.title : undefined}>
          {grouped && <div className="canvas-context-menu-label" title={node.title}>{node.title}</div>}
          {(node.kind === 'chat' || node.kind === 'markdown') && <>
            <button type="button" className="canvas-context-menu-item" role="menuitem" tabIndex={-1}
              onClick={() => openTab(node.id)}>
              <PanelsTopLeft size={16} aria-hidden="true" /> Открыть в отдельной вкладке
            </button>
            <button type="button" className="canvas-context-menu-item" role="menuitem" tabIndex={-1}
              onClick={() => openBesideCanvas(node.id)}>
              <Columns2 size={16} aria-hidden="true" /> Открыть рядом с канвасом
            </button>
          </>}
          {node.kind === 'chat' && node.archived && (
            <button type="button" className="canvas-context-menu-item" role="menuitem" tabIndex={-1}
              onClick={() => { close(); reopen(node); }}>
              <ArchiveRestore size={16} aria-hidden="true" /> Вернуть в работу
            </button>
          )}
          {node.kind === 'workspace' && <>
            <button type="button" className="canvas-context-menu-item" role="menuitem" tabIndex={-1}
              onClick={() => { close(); openWorkspaceLink(node); }}>
              <ArrowUpRight size={16} aria-hidden="true" /> Открыть доску
            </button>
            <button type="button" className="canvas-context-menu-item" role="menuitem" tabIndex={-1}
              onClick={() => { close(); copyWorkspaceLink(node); }}>
              <Copy size={16} aria-hidden="true" /> Скопировать ссылку
            </button>
            <button type="button" className="canvas-context-menu-item" role="menuitem" tabIndex={-1}
              onClick={() => { close(); removeWorkspaceLink(node); }}>
              <Unlink2 size={16} aria-hidden="true" /> Убрать ссылку…
            </button>
          </>}
          {(node.kind === 'frame' || node.kind === 'folder') && node.path && (
            <button type="button" className="canvas-context-menu-item" role="menuitem" tabIndex={-1}
              onClick={() => { close(); openFolder(node.path); }}>
              <FolderOpen size={16} aria-hidden="true" />
              Открыть папку
            </button>
          )}
          {(node.path || (node.archived && node.artifactPath)) && (
            <button type="button" className="canvas-context-menu-item" role="menuitem" tabIndex={-1}
              onClick={() => { close(); reveal(node.id); }}>
              <FolderOpen size={16} aria-hidden="true" />
              Показать в Finder
            </button>
          )}
          {node.kind === 'chat' && node.threadId && (
            <a className="canvas-context-menu-item" role="menuitem" tabIndex={-1}
              href={'codex://threads/' + encodeURIComponent(node.threadId)}
              onClick={() => requestAnimationFrame(close)}>
              <ArrowUpRight size={16} aria-hidden="true" />
              Открыть в Codex
            </a>
          )}
          {(node.kind === 'frame' || node.kind === 'folder') && node.path && (
            <button type="button" className="canvas-context-menu-item folder-trash-item" role="menuitem" tabIndex={-1}
              onClick={() => { close(); trashFolder(node); }}>
              <Trash2 size={16} aria-hidden="true" />
              Удалить папку…
            </button>
          )}
        </div>
      ))}
    </div>,
    document.body,
  );
}
