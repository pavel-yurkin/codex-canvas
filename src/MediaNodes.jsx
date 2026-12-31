import { isSpreadsheet } from './spreadsheets.js';
import { isPresentation } from './presentations.js';
import { SpreadsheetCard } from './Spreadsheet.jsx';
import { PresentationCard } from './Presentation.jsx';
import ConnectionHandles from './ConnectionHandles.jsx';
import { CanvasTitleBadge } from './CanvasTitles.jsx';
import { memo, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useStore } from '@xyflow/react';
import { ArrowUpRight, Check, File, FilePenLine, FileText, Folder, Globe, Image, LayoutDashboard, Palette, Pencil, StickyNote, Unlink2, X } from 'lucide-react';
import { NoteOverview, useArtifact } from './ArtifactPreview.jsx';
import { MarkdownImageRevision } from './BoardMarkdown.jsx';
import ChatImage, { canvasImagePath } from './ChatImage.jsx';
import { colorLabel } from './CanvasColorPalette.jsx';
import { notePreview } from './note-preview.js';
import { CanvasMarkdownEditorContext } from './canvas-markdown-editor.js';
import { workspaceAPIPath, workspaceId } from './workspace-api.js';
import { api, canRenameMarkdownFile } from './board.js';
import useCardPreview from './useCardPreview.js';
import { fileManager } from './platform.js';
import './media-nodes.css';
import './workspace-node.css';

function MediaCard({ node, selected, Icon, linkStart, headingTitle, headingAction, className = '',
  label = node.title, displayTitle = node.title, children }) {
  return (<>
    <article className={`media-node media-node-${node.kind}${selected || linkStart ? ' media-node-selected' : ''}${className ? ' ' + className : ''}`}
      aria-label={label}>
      <ConnectionHandles />
      <div className="media-node-heading">
        <Icon size={16} aria-hidden="true" />
        {headingTitle ?? <strong data-canvas-title title={node.title}>{node.title}</strong>}
        {headingAction}
      </div>
      {children}
    </article>
    <CanvasTitleBadge title={displayTitle} />
  </>);
}

export function LinkNode({ data, selected }) {
  const { node, linkStart, placing } = data;
  const url = node.url;
  const host = new URL(url).hostname;
  const resource = '/nodes/' + node.id;
  const visible = useCardPreview(data, selected);
  const [preview, setPreview] = useState(null);
  const metadata = preview?.url === url ? preview : null;
  const [failedImage, setFailedImage] = useState(null);
  useEffect(() => {
    if (!visible || metadata) return;
    let active = true;
    api(resource + '/link-preview').then(result => {
      if (active) setPreview({ ...result, url });
    }, () => {
      if (active) setPreview({ url });
    });
    return () => { active = false; };
  }, [metadata, resource, url, visible]);

  const title = node.title === host ? metadata?.title || host : node.title;
  return <MediaCard node={node} selected={selected} linkStart={linkStart} Icon={Globe}
    label={title} displayTitle={title} headingTitle={<strong data-canvas-title title={title}>{title}</strong>}
    headingAction={!placing && <a className="icon-btn image-open-button nodrag nopan" aria-label="Открыть ссылку"
      title="Открыть ссылку" href={url} target="_blank" rel="noopener noreferrer" onClick={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}><ArrowUpRight size={16} aria-hidden="true" /></a>}>
    <div className="web-link-preview">
      {visible && metadata?.hasImage && failedImage !== url
        ? <img src={workspaceAPIPath(resource + '/link-image')} alt="" draggable={false} onError={() => setFailedImage(url)} />
        : <><Globe size={25} aria-hidden="true" />{metadata?.description && <p>{metadata.description}</p>}</>}
    </div>
    <div className="web-link-host" title={url}>{host}</div>
  </MediaCard>;
}

function StickyTitleEditor({ node, editable, saveTitle }) {
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const errorId = useId();
  const initialTitle = useRef(node.title);
  const form = useRef(null);
  const input = useRef(null);
  const button = useRef(null);
  const restoreFocus = useRef(false);
  const editing = editable && draft !== null;

  useEffect(() => {
    if (editing) {
      input.current?.focus({ preventScroll: true });
      input.current?.select();
    } else if (restoreFocus.current) {
      restoreFocus.current = false;
      button.current?.focus({ preventScroll: true });
    }
  }, [editing]);

  function close(focusTitle) {
    restoreFocus.current = focusTitle;
    setDraft(null);
    setError('');
  }

  async function submit(event) {
    event.preventDefault();
    event.stopPropagation();
    if (saving) return;

    const title = draft.trim().replace(/\s+/gu, ' ').normalize('NFC');
    if (!title || Array.from(title).length > 100) {
      setError('Введи название от 1 до 100 символов.');
      input.current?.focus({ preventScroll: true });
      return;
    }
    if (title === node.title) {
      close(true);
      return;
    }
    if (node.title !== initialTitle.current) {
      setError('Название уже изменилось. Нажми Esc и открой редактор снова.');
      return;
    }

    setSaving(true);
    try {
      await saveTitle(node.id, title);
      close(Boolean(form.current?.contains(document.activeElement)));
    } catch (problem) {
      setError(problem.message || 'Не удалось сохранить название. Попробуй ещё раз.');
    } finally {
      setSaving(false);
    }
  }

  if (!editable) return <strong data-canvas-title title={node.title}>{node.title}</strong>;
  if (!editing) {
    return (
      <button className="sticky-title-button nodrag nopan" type="button" ref={button}
        aria-label={`Переименовать стикер «${node.title}»`} title={node.title}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
        }}
        onClick={event => {
          event.stopPropagation();
          initialTitle.current = node.title;
          setDraft(node.title);
        }}>
        <strong data-canvas-title>{node.title}</strong>
        <Pencil size={12} aria-hidden="true" />
      </button>
    );
  }

  return (
    <form className="sticky-title-editor nodrag nopan" ref={form} onSubmit={submit}
      onClick={event => event.stopPropagation()}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          if (!saving) close(true);
        }
      }}>
      <input ref={input} type="text" aria-label="Название стикера" value={draft} readOnly={saving}
        aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
        onChange={event => {
          setDraft(event.target.value);
          setError('');
        }} />
      <button className="sticky-title-confirm" type="submit" disabled={saving}
        aria-label="Сохранить название" title="Сохранить название">
        <Check size={14} aria-hidden="true" />
      </button>
      {error && <span className="sticky-title-error" id={errorId} role="alert">{error}</span>}
    </form>
  );
}

function readStickerDraft(id, savedText) {
  try {
    return sessionStorage.getItem('canvas-sticker-draft:' + id) ?? savedText;
  } catch {
    return savedText;
  }
}

export function hasStickerDraft(id) {
  return readStickerDraft(id, null) !== null;
}

function storeStickerDraft(id, draft, savedText) {
  try {
    const key = 'canvas-sticker-draft:' + id;
    if (draft === savedText) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, draft);
  } catch {
    // The local editor still retains the draft when session storage is disabled.
  }
}

export function StickyNode({ data, selected }) {
  const { node, saveSticky, saveStickyTitle, openStickerPalette, focusSticker, linkStart, placing } = data;
  const [value, setValue] = useState(() => readStickerDraft(node.id, node.text || ''));
  const [writeFailed, setWriteFailed] = useState(false);
  const draft = useRef(value);
  const saved = useRef(node.text || '');
  const write = useRef(saveSticky);
  const timer = useRef(null);
  const active = useRef(false);
  const mounted = useRef(false);
  const editor = useRef(null);
  write.current = saveSticky;

  async function saveDraft() {
    clearTimeout(timer.current);
    timer.current = null;
    if (active.current || draft.current === saved.current) return;

    active.current = true;
    const text = draft.current;
    try {
      await write.current(node.id, text);
      saved.current = text;
      storeStickerDraft(node.id, draft.current, saved.current);
      if (mounted.current) setWriteFailed(false);
    } catch {
      if (mounted.current) setWriteFailed(true);
      return;
    } finally {
      active.current = false;
    }

    if (mounted.current && draft.current !== saved.current && !timer.current) saveDraft();
  }

  useEffect(() => {
    mounted.current = true;
    if (draft.current !== saved.current) timer.current = setTimeout(saveDraft, 300);
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
      timer.current = null;
    };
  }, []);

  useEffect(() => {
    if (!focusSticker) return;
    const frame = requestAnimationFrame(() => editor.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [focusSticker]);

  return (
    <MediaCard node={node} selected={selected} linkStart={linkStart} Icon={StickyNote}
      headingTitle={<StickyTitleEditor node={node} editable={!placing} saveTitle={saveStickyTitle} />}
      headingAction={!placing && (
        <button type="button" className="sticky-color-toggle nodrag nopan" aria-haspopup="menu" aria-expanded={data.stickerPaletteOpen}
          title={`Цвет стикера: ${colorLabel(node.color)}`} aria-label={`Цвет стикера: ${colorLabel(node.color)}`}
          onClick={event => openStickerPalette(event, node.id)}>
          <Palette size={15} aria-hidden="true" />
        </button>
      )}>
      <textarea className="sticky-text nodrag nopan nowheel" ref={editor}
        aria-label={`Текст стикера ${node.title}`} placeholder="Текст стикера…" value={value}
        onClick={event => event.stopPropagation()}
        onChange={event => {
          const text = event.target.value;
          draft.current = text;
          setValue(text);
          storeStickerDraft(node.id, text, saved.current);
          clearTimeout(timer.current);
          timer.current = setTimeout(saveDraft, 300);
        }}
        onBlur={saveDraft} />
      {writeFailed && (
        <button type="button" className="sticky-retry nodrag nopan" onClick={event => {
          event.stopPropagation();
          saveDraft();
        }}>Повторить сохранение</button>
      )}
    </MediaCard>
  );
}

export function ImageNode({ data, selected }) {
  const { node, linkStart, placing } = data;
  const src = canvasImagePath('nodes', node.id);
  return (
    <MediaCard node={node} selected={selected} linkStart={linkStart} Icon={Image}
      headingAction={!placing && (
        <a className="icon-btn image-open-button nodrag nopan" href={src} target="_blank" rel="noreferrer"
          aria-label={`Открыть изображение: ${node.title}`} title="Открыть изображение"
          onClick={event => event.stopPropagation()}>
          <ArrowUpRight size={15} aria-hidden="true" />
        </a>
      )}>
      <div className="media-node-picture" onDragStart={event => event.preventDefault()}>
        <ChatImage src={src} alt={node.title} linked={false} />
      </div>
    </MediaCard>
  );
}

export function WorkspaceNode({ data, selected }) {
  const { node, workspaces, placing, openWorkspaceLink, removeWorkspaceLink } = data;
  const target = workspaces?.find(workspace => workspace.id === node.targetWorkspaceId);
  const unavailable = Boolean(workspaces && !target);
  const title = target?.title || node.title;
  const kind = target?.parentWorkspaceId === workspaceId ? 'Вложенная доска' : 'Доска';
  return (
    <article className={`media-node media-node-workspace${selected ? ' media-node-selected' : ''}`}
      aria-label={title} data-unavailable={unavailable}>
      <div className="media-node-heading">
        <span className="workspace-node-icon"><LayoutDashboard size={20} aria-hidden="true" /></span>
        <div className="workspace-node-label">
          <span>{unavailable ? 'Доска недоступна' : kind}</span>
          <strong data-canvas-title title={title}>{title}</strong>
        </div>
        {!placing && (
          <div className="workspace-node-actions nodrag nopan" onDoubleClick={event => event.stopPropagation()}>
            <button type="button" className="button workspace-node-open" disabled={unavailable}
              aria-label={`Открыть доску «${title}»`} title="Открыть доску"
              onClick={event => { event.stopPropagation(); openWorkspaceLink(node); }}>
              <span>Открыть</span><ArrowUpRight size={16} aria-hidden="true" />
            </button>
            <button type="button" className="icon-btn workspace-node-remove"
              aria-label={`Убрать ссылку на доску «${title}»`} title="Убрать только ссылку с канваса"
              onClick={event => { event.stopPropagation(); removeWorkspaceLink(node); }}>
              <Unlink2 size={15} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      <CanvasTitleBadge title={title} />
    </article>
  );
}

export function DirectoryEntryNode({ data, selected }) {
  if (isSpreadsheet(data.node)) return <SpreadsheetCard Card={MediaCard} data={data} selected={selected} />;
  if (isPresentation(data.node)) return <PresentationCard Card={MediaCard} data={data} selected={selected} />;
  const { node, linkStart, placing, openFolder, reveal } = data;
  const folder = node.kind === 'folder';
  const name = node.path?.split('/').at(-1) || node.title;
  const extension = name.match(/\.([^./]+)$/u)?.[1];
  const type = folder ? 'Папка' : extension && extension.length <= 12 ? `${extension.toUpperCase()} · файл` : 'Файл';
  const action = folder ? 'Открыть папку' : `Показать файл в ${fileManager}`;
  return (
    <MediaCard node={node} selected={selected} linkStart={linkStart} Icon={folder ? Folder : File}
      className="media-node-entry" headingTitle={<strong data-canvas-title title={node.path}>{node.title}</strong>}
      headingAction={!placing && (
        <button type="button" className="icon-btn entry-open-button nodrag nopan" aria-label={`${action}: ${node.title}`} title={action}
          onClick={event => {
            event.stopPropagation();
            if (folder) openFolder(node.path);
            else reveal(node.id);
          }} onDoubleClick={event => event.stopPropagation()}>
          <ArrowUpRight size={15} aria-hidden="true" />
        </button>
      )}>
      <div className="entry-node-kind" title={node.path}>{type}</div>
    </MediaCard>
  );
}

export function MarkdownNode({ data, selected }) {
  const { node, linkStart, placing, openMarkdown, openNote, markdownRevision, overviewHeading, previewsReady,
    editingMarkdown, focusMarkdown, openCanvasMarkdown, closeCanvasMarkdown, renameFile } = data;
  const detail = useStore(state => {
    if (editingMarkdown) return 'edit';
    const [panX, panY, zoom] = state.transform;
    if (!previewsReady || (zoom < 0.55 && !selected)) return 'title';
    if (selected) return 'preview';
    const position = state.nodeLookup.get(node.id)?.internals.positionAbsolute;
    if (!position || !state.width || !state.height) return 'card';
    const left = position.x * zoom + panX;
    const top = position.y * zoom + panY;
    const inViewport = left < state.width && top < state.height
      && left + node.width * zoom > 0 && top + node.height * zoom > 0;
    return inViewport ? 'preview' : 'card';
  });
  return <MarkdownCard node={node} selected={selected} linkStart={linkStart} detail={detail}
    showActions={editingMarkdown || (!placing && detail !== 'title')}
    openMarkdown={openMarkdown} openNote={openNote} markdownRevision={markdownRevision}
    overviewHeading={overviewHeading} focusMarkdown={focusMarkdown}
    openCanvasMarkdown={openCanvasMarkdown} closeCanvasMarkdown={closeCanvasMarkdown} renameFile={renameFile} />;
}

function EmbeddedMarkdown({ id, focused }) {
  const renderDocument = useContext(CanvasMarkdownEditorContext);
  return (
    <section id="canvas-markdown-editor" className="canvas-markdown-editor nodrag nopan nowheel"
      aria-label="Редактор Markdown на канвасе" onClick={stopMarkdownEvent}
      onDoubleClick={stopMarkdownEvent} onContextMenu={stopMarkdownEvent}
      onDragOver={preventCanvasFileDrop} onDrop={preventCanvasFileDrop}>
      {renderDocument?.(id, { inline: true, focused })}
    </section>
  );
}

const stopMarkdownEvent = event => event.stopPropagation();
const preventCanvasFileDrop = event => {
  if (event.dataTransfer.types.includes('Files')) event.preventDefault();
};

// Selection and panning replace the canvas data wrappers. Only redraw a note
// when its own content, controls or level of detail actually changes.
const MarkdownCard = memo(function MarkdownCard({
  node, selected, linkStart, detail, showActions, openMarkdown, openNote, markdownRevision, overviewHeading,
  focusMarkdown, openCanvasMarkdown, closeCanvasMarkdown, renameFile,
}) {
  const editing = detail === 'edit';
  const showPreview = detail === 'preview';
  const { artifact, error, imageRevision } = useArtifact(node.id, true, node.path + ':' + markdownRevision, showPreview);
  const { heading: previewHeading, markdown } = useMemo(() => notePreview(artifact?.markdown ?? null), [artifact?.markdown]);
  const heading = showPreview && artifact ? previewHeading : overviewHeading ?? previewHeading;
  const title = heading || node.title;
  const fileName = node.path?.split('/').at(-1) ?? node.title;
  const label = title === node.title ? title : `${title} — файл ${node.title}`;
  const editLabel = editing ? 'Свернуть редактор' : 'Редактировать Markdown на канвасе';
  const actions = showActions && (
    <div className="markdown-card-actions nodrag nopan" onDoubleClick={stopMarkdownEvent}>
      {canRenameMarkdownFile(node) && <button className="icon-btn markdown-edit-button" type="button"
        aria-label="Переименовать файл" title={`Переименовать файл «${fileName}»`}
        onClick={event => { event.stopPropagation(); renameFile(node); }}>
        <FilePenLine size={15} aria-hidden="true" />
      </button>}
      <button className="icon-btn markdown-edit-button markdown-edit-on-canvas" type="button"
        title={editLabel} aria-label={editLabel} aria-expanded={editing}
        aria-controls={editing ? 'canvas-markdown-editor' : undefined}
        onClick={event => {
          event.stopPropagation();
          if (editing) closeCanvasMarkdown();
          else openCanvasMarkdown(node.id);
        }}>
        {editing ? <X size={15} aria-hidden="true" /> : <Pencil size={15} aria-hidden="true" />}
      </button>
      <button className="icon-btn markdown-edit-button" type="button" title="Открыть заметку во вкладке"
        aria-label={editing ? 'Открыть заметку во вкладке' : 'Открыть заметку'}
        onClick={event => { event.stopPropagation(); openMarkdown(node.id); }}>
        <ArrowUpRight size={17} aria-hidden="true" />
      </button>
    </div>
  );
  return (
    <MediaCard node={node} selected={selected} linkStart={linkStart} Icon={FileText} headingAction={actions}
      className={editing ? 'note-editing' : detail === 'title' ? 'note-title-only' : undefined}
      label={label} displayTitle={title}
      headingTitle={<strong data-canvas-title title={title !== fileName ? title + '\n' + fileName : fileName}>{title}</strong>}>
      {editing && <EmbeddedMarkdown id={node.id} focused={focusMarkdown} />}
      {showPreview && (
        <MarkdownImageRevision.Provider value={imageRevision}>
          <NoteOverview id={node.id} markdown={markdown} error={error} heading={heading} openNote={openNote} />
        </MarkdownImageRevision.Provider>
      )}
    </MediaCard>
  );
});
