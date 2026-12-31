import { isSpreadsheet } from './spreadsheets.js';
import { isPresentation } from './presentations.js';
import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ArchiveRestore, ArrowUpRight, Columns2, Copy, Eye, EyeOff, FileDown, FolderOpen, FolderPlus, Maximize, MessageSquarePlus, PanelsTopLeft, Pencil, Trash2, Unlink2 } from 'lucide-react';
import { canRenameMarkdownFile, canSaveChatTranscript } from './board.js';
import { CanvasColorPalette } from './CanvasColorPalette.jsx';
import { OpenCodexLink } from './ChatPanel.jsx';
import { canHideCard, planCardRemoval } from './canvas-removal.js';
import { fileManager } from './platform.js';
import './canvas-menu.css';

const margin = 8;

export function isContextMenuKey(event) {
  return event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
}

export function CardRemovalActions({ nodes, onVisibility, onRemove, closeMenu }) {
  const single = nodes.length === 1 ? nodes[0] : null;
  if (!nodes.length || (!single && nodes.some(node => node.hidden))) return null;
  const restore = single?.hidden;
  const canChangeVisibility = nodes.every(canHideCard);
  const { deleting, label } = planCardRemoval(nodes);
  if (!canChangeVisibility && !deleting) return null;
  const Icon = restore ? Eye : EyeOff;
  const button = closeMenu
    ? { className: 'canvas-context-menu-item', role: 'menuitem', tabIndex: -1 }
    : { className: 'button outline' };
  return (
    <div className={closeMenu ? 'canvas-context-menu-group' : 'inspect-removal'} role="group" aria-label="Действия с карточками">
      {canChangeVisibility && <button type="button" {...button} onClick={() => { closeMenu?.(); onVisibility(nodes, !restore); }}>
        <Icon size={closeMenu ? 16 : 14} aria-hidden="true" />
        {restore ? 'Вернуть на канвас' : 'Скрыть с канваса…'}
      </button>}
      {deleting && (
        <button type="button" {...button} data-trash onClick={() => { closeMenu?.(); onRemove(nodes); }}>
          <Trash2 size={closeMenu ? 16 : 14} aria-hidden="true" />
          {label}…
        </button>
      )}
    </div>
  );
}

export default function CanvasContextMenu({ menu, nodes, edge, onColor, discuss, rename, reveal, openInCodex, openFolder, trashFolder, openPresentation, openTab, openBesideCanvas, reopen,
  openWorkspaceLink, copyWorkspaceLink, removeWorkspaceLink, exportChat, onVisibility, onRemove, close }) {
  const menuRef = useRef(null);
  const grouped = nodes.length > 1;
  const actions = menu.picker || (grouped && !edge) ? [] : nodes;

  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!element) return;
    const position = () => {
      const { offsetWidth, offsetHeight } = element;
      element.style.left = `${Math.max(margin, Math.min(menu.x, window.innerWidth - offsetWidth - margin))}px`;
      element.style.top = `${Math.max(margin, Math.min(menu.y, window.innerHeight - offsetHeight - margin))}px`;
    };
    const dismissOutside = event => {
      if (menu.picker && menu.anchor.contains(event.target)) return;
      if (!element.contains(event.target)) close();
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(element);
    const initial = element.querySelector('.canvas-context-menu-item') ?? element.querySelector('[aria-checked="true"], [data-active="true"]')
      ?? element.querySelector('button');
    initial?.focus({ preventScroll: true });
    document.addEventListener('pointerdown', dismissOutside, true);
    window.addEventListener('resize', position);
    return () => {
      observer.disconnect();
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

    const actions = [...menuRef.current.querySelectorAll('[role^="menuitem"]')];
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
      aria-label={edge ? 'Элементы связи' : grouped ? 'Выделенные элементы' : nodes[0]?.title ?? 'Действия в папке'}
      onContextMenu={event => event.preventDefault()}
      onKeyDown={navigate}
      onBlur={event => {
        if (menu.picker && event.relatedTarget === menu.anchor) return;
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close();
      }}>
      {nodes.length > 0 && <CanvasColorPalette menu items={edge ? [edge] : nodes} edge={edge}
        onChange={color => {
          if (menu.picker) menu.anchor.focus({ preventScroll: true });
          close();
          onColor(color);
        }} />}
      {!menu.picker && !edge && nodes.length > 0 && nodes.every(item => !item.hidden && item.kind !== 'workspace' && !item.historyOnly && !item.folderOnly && !item.id.startsWith('file-'))
        && <button type="button" className="canvas-context-menu-item" role="menuitem" tabIndex={-1}
          onClick={() => discuss(nodes)}>
          <MessageSquarePlus size={16} aria-hidden="true" /> Обсудить с Codex
        </button>}
      {menu.createFolder && (
        <button type="button" className="canvas-context-menu-item" role="menuitem" tabIndex={-1}
          onClick={() => { close(); menu.createFolder(); }}>
          <FolderPlus size={16} aria-hidden="true" />
          {nodes.length ? 'Создать подпапку' : 'Создать папку'}
        </button>
      )}
      {actions.map(node => (
        <div key={node.id} className="canvas-context-menu-group" role="group" aria-label={grouped ? node.title : undefined}>
          {grouped && <div className="canvas-context-menu-label" title={node.title}>{node.title}</div>}
          {isPresentation(node) && (
            <button type="button" className="canvas-context-menu-item" role="menuitem" tabIndex={-1}
              onClick={() => openPresentation(node.id)}>
              <Maximize size={16} aria-hidden="true" /> На весь экран
            </button>
          )}
          {(['chat', 'markdown', 'link'].includes(node.kind) || isSpreadsheet(node) || isPresentation(node)) && <>
            <button type="button" className="canvas-context-menu-item" role="menuitem" tabIndex={-1}
              onClick={() => openTab(node.id)}>
              <PanelsTopLeft size={16} aria-hidden="true" /> {node.kind === 'link' ? 'Открыть во вкладке' : 'Открыть в отдельной вкладке'}
            </button>
            <button type="button" className="canvas-context-menu-item" role="menuitem" tabIndex={-1}
              onClick={() => openBesideCanvas(node.id)}>
              <Columns2 size={16} aria-hidden="true" /> Открыть рядом с канвасом
            </button>
          </>}
          {!edge && (canRenameMarkdownFile(node) || (!node.imported &&
            (isPresentation(node) || isSpreadsheet(node) || ['image', 'chat', 'sticky', 'frame', 'link'].includes(node.kind)))) && (
            <button type="button" className="canvas-context-menu-item" role="menuitem" tabIndex={-1}
              onClick={() => { close(); rename(node); }}>
              <Pencil size={16} aria-hidden="true" /> {canRenameMarkdownFile(node) ? 'Переименовать файл'
                : node.kind === 'link' ? 'Переименовать ссылку' : 'Переименовать'}
            </button>
          )}
          {node.kind === 'chat' && node.archived && (
            <button type="button" className="canvas-context-menu-item" role="menuitem" tabIndex={-1}
              onClick={() => { close(); reopen(node); }}>
              <ArchiveRestore size={16} aria-hidden="true" /> Вернуть в работу
            </button>
          )}
          {!edge && canSaveChatTranscript(node) && (
            <button type="button" className="canvas-context-menu-item" role="menuitem" tabIndex={-1}
              onClick={() => { close(); exportChat(node.id); }}>
              <FileDown size={16} aria-hidden="true" /> Сохранить переписку в .md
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
              Показать в {fileManager}
            </button>
          )}
          {node.kind === 'chat' && (
            <OpenCodexLink className="canvas-context-menu-item" role="menuitem" tabIndex={-1}
              node={node} openInCodex={openInCodex} onClick={() => requestAnimationFrame(close)}>
              <ArrowUpRight size={16} aria-hidden="true" />
              Открыть в Codex
            </OpenCodexLink>
          )}
          {(node.kind === 'frame' || node.kind === 'folder') && node.path && (
            <button type="button" className="canvas-context-menu-item" data-trash role="menuitem" tabIndex={-1}
              onClick={() => { close(); trashFolder(node); }}>
              <Trash2 size={16} aria-hidden="true" />
              Удалить папку…
            </button>
          )}
        </div>
      ))}
      {!menu.picker && !edge && (
        <CardRemovalActions nodes={nodes} onVisibility={onVisibility} onRemove={onRemove} closeMenu={close} />
      )}
    </div>,
    document.body,
  );
}
