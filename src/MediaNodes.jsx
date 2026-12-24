import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Handle, Position, useStore } from '@xyflow/react';
import { ArrowUpRight, Check, File, FileText, Folder, Image, LayoutDashboard, Palette, Pencil, StickyNote, Unlink2 } from 'lucide-react';
import { NoteOverview, useArtifact } from './ArtifactPreview.jsx';
import ChatImage, { canvasImagePath } from './ChatImage.jsx';
import { notePreview } from './note-preview.js';
import { workspaceId } from './workspace-api.js';
import './media-nodes.css';
import './workspace-node.css';

const stickerColors = [
  { value: null, label: 'По умолчанию' },
  { value: '1', label: 'Красный' },
  { value: '2', label: 'Оранжевый' },
  { value: '3', label: 'Жёлтый' },
  { value: '4', label: 'Зелёный' },
  { value: '5', label: 'Бирюзовый' },
  { value: '6', label: 'Фиолетовый' },
];

function MediaCard({ node, selected, Icon, linkStart, headingTitle, headingAction, className = '', label = node.title, children }) {
  return (
    <article className={`media-node media-node-${node.kind}${selected || linkStart ? ' media-node-selected' : ''}${className ? ' ' + className : ''}`}
      data-sticker-color={node.kind === 'sticky' ? node.color ?? 'default' : undefined}
      aria-label={label}>
      <Handle type="target" id="in" position={Position.Left} />
      <Handle type="source" id="out" position={Position.Right} />
      <div className="media-node-heading">
        <Icon size={16} aria-hidden="true" />
        {headingTitle ?? <strong title={node.title}>{node.title}</strong>}
        {headingAction}
      </div>
      {children}
    </article>
  );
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

  if (!editable) return <strong title={node.title}>{node.title}</strong>;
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
        <strong>{node.title}</strong>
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

function storeStickerDraft(id, draft, savedText) {
  try {
    const key = 'canvas-sticker-draft:' + id;
    if (draft === savedText) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, draft);
  } catch {
    // The local editor still retains the draft when session storage is disabled.
  }
}

function StickyColorPicker({ node, saveColor }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const control = useRef(null);
  const toggle = useRef(null);
  const paletteId = useId();
  const color = stickerColors.find(choice => choice.value === node.color) ?? stickerColors[0];

  useEffect(() => {
    if (!open) return;
    control.current?.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });

    function dismissOutside(event) {
      if (!control.current?.contains(event.target)) setOpen(false);
    }

    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, [open]);

  function close(restoreFocus = false) {
    if (restoreFocus) toggle.current?.focus({ preventScroll: true });
    setOpen(false);
  }

  async function choose(value) {
    if (saving) return;
    if (value === color.value) {
      close(true);
      return;
    }
    setSaving(true);
    setFailed(false);
    try {
      await saveColor(node.id, value);
      close(control.current?.contains(document.activeElement));
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  function navigate(event) {
    if (!open && event.key === 'Escape') return;
    event.stopPropagation();
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
      return;
    }

    const directions = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
    const step = directions[event.key];
    if (!step) return;
    const choices = [...control.current.querySelectorAll('.sticky-color-choice')];
    const index = choices.indexOf(event.target);
    if (index === -1) return;
    event.preventDefault();
    choices[(index + step + choices.length) % choices.length].focus({ preventScroll: true });
  }

  return (
    <div className="sticky-color-control nodrag nopan" ref={control}
      onClick={event => event.stopPropagation()}
      onMouseDown={event => {
        // WebKit can blur the focused swatch before a pointer click reaches another button.
        if (open && event.button === 0) event.preventDefault();
      }}
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close();
      }}
      onKeyDown={navigate}>
      <button className="sticky-color-toggle" type="button" ref={toggle}
        aria-label={`Цвет стикера: ${color.label}`} title={`Цвет стикера: ${color.label}`}
        aria-expanded={open} aria-controls={open ? paletteId : undefined}
        onClick={() => {
          setFailed(false);
          setOpen(current => !current);
        }}>
        <Palette size={15} aria-hidden="true" />
      </button>
      {open && (
        <div className="sticky-color-palette" id={paletteId} role="group"
          aria-label="Цвета стикера" aria-busy={saving}>
          <div className="sticky-color-choices">
            {stickerColors.map(({ value, label }) => (
              <button key={value ?? 'default'} className="sticky-color-choice" type="button"
                data-sticker-color={value ?? 'default'} title={label} aria-label={label}
                aria-pressed={value === color.value} aria-disabled={saving} onClick={() => choose(value)}>
                {value === color.value && <Check size={12} strokeWidth={2.5} aria-hidden="true" />}
              </button>
            ))}
          </div>
          {failed && <p className="sticky-color-error" role="alert">Выбери цвет ещё раз</p>}
        </div>
      )}
    </div>
  );
}

export function StickyNode({ data, selected }) {
  const { node, saveSticky, saveStickyTitle, saveStickyColor, focusSticker, linkStart, placing } = data;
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
      headingAction={<StickyColorPicker node={node} saveColor={saveStickyColor} />}>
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
          <strong title={title}>{title}</strong>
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
    </article>
  );
}

export function DirectoryEntryNode({ data, selected }) {
  const { node, linkStart, placing, openFolder, reveal } = data;
  const folder = node.kind === 'folder';
  const name = node.path?.split('/').at(-1) || node.title;
  const extension = name.match(/\.([^./]+)$/u)?.[1];
  const type = folder ? 'Папка' : extension && extension.length <= 12 ? `${extension.toUpperCase()} · файл` : 'Файл';
  const action = folder ? 'Открыть папку' : 'Показать файл в Finder';
  return (
    <MediaCard node={node} selected={selected} linkStart={linkStart} Icon={folder ? Folder : File}
      className="media-node-entry" headingTitle={<strong title={node.path}>{node.title}</strong>}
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
  const { node, linkStart, placing, openMarkdown, openNote, markdownRevision } = data;
  const zoomedOut = useStore(state => state.transform[2] < 0.55);
  const titleOnly = zoomedOut && !selected;
  const { artifact, error } = useArtifact(node.id, true, node.path + ':' + markdownRevision);
  const { heading, markdown } = useMemo(() => notePreview(artifact?.markdown ?? null), [artifact?.markdown]);
  const title = heading || node.title;
  const label = title === node.title ? title : `${title} — файл ${node.title}`;
  const edit = !placing && (
    <button className="icon-btn markdown-edit-button nodrag nopan" type="button"
      title="Открыть заметку" aria-label="Открыть заметку"
      onClick={event => { event.stopPropagation(); openMarkdown(node.id); }}>
      <Pencil size={14} aria-hidden="true" />
    </button>
  );
  return (
    <MediaCard node={node} selected={selected} linkStart={linkStart} Icon={FileText} headingAction={edit}
      className={titleOnly ? 'note-title-only' : undefined}
      label={label}
      headingTitle={<strong title={heading && heading !== node.title ? heading + '\n' + node.title : node.title}>{title}</strong>}>
      <NoteOverview id={node.id} markdown={markdown} error={error} heading={heading} openNote={openNote} />
    </MediaCard>
  );
}
