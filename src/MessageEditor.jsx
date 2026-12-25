import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Bold, ClipboardPaste, Code, Eye, Italic, List, Paperclip, Pencil, Square, X } from 'lucide-react';
import BoardMarkdown from './BoardMarkdown.jsx';
import './editor.css';

const formats = [
  { id: 'bold', label: 'Полужирный', Icon: Bold, marker: '**', key: 'b' },
  { id: 'italic', label: 'Курсив', Icon: Italic, marker: '*', key: 'i' },
  { id: 'code', label: 'Код', Icon: Code },
  { id: 'list', label: 'Список', Icon: List },
];

const maxImageSize = 8 * 1024 * 1024;
const maxTotalSize = 15 * 1024 * 1024;
const acceptedImages = 'image/png,image/jpeg,image/gif,image/webp,image/avif';

function Attachment({ file, remove }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const blob = URL.createObjectURL(file);
    setUrl(blob);
    return () => URL.revokeObjectURL(blob);
  }, [file]);
  return (
    <div className="editor-attachment">
      {url && <img src={url} alt="" />}
      <span title={file.name}>{file.name}</span>
      <button type="button" className="editor-tool" title="Убрать вложение" aria-label={'Убрать ' + file.name} onClick={remove}>
        <X size={13} />
      </button>
    </div>
  );
}

export function formatSelection(value, start, end, format) {
  const selected = value.slice(start, end);
  if (format.id === 'list') {
    const firstLine = start === 0 ? 0 : value.lastIndexOf('\n', start - 1) + 1;
    const followingLine = value.indexOf('\n', end);
    const endLine = followingLine === -1 ? value.length : followingLine;
    const lines = value.slice(firstLine, endLine);
    const replacement = lines.split('\n').map(line => /^\s*[-+*]\s/.test(line) ? line : '- ' + line).join('\n');
    return {
      value: value.slice(0, firstLine) + replacement + value.slice(endLine),
      start: lines ? firstLine : firstLine + replacement.length,
      end: firstLine + replacement.length,
    };
  }

  let prefix = format.marker;
  let suffix = format.marker;
  if (format.id === 'code') {
    const backticks = (selected.match(/`+/g) || []).map(mark => mark.length);
    const minimum = selected.includes('\n') ? 3 : 1;
    const fence = '`'.repeat(Math.max(minimum, ...backticks.map(length => length + 1)));
    if (selected.includes('\n')) {
      prefix = (start > 0 && value[start - 1] !== '\n' ? '\n' : '') + fence + '\n';
      suffix = '\n' + fence + (value[end] && value[end] !== '\n' ? '\n' : '');
    } else {
      prefix = fence + (selected.startsWith('`') ? ' ' : '');
      suffix = (selected.endsWith('`') ? ' ' : '') + fence;
    }
  }
  if (selected && value.slice(start - prefix.length, start) === prefix && value.slice(end, end + suffix.length) === suffix) {
    return {
      value: value.slice(0, start - prefix.length) + selected + value.slice(end + suffix.length),
      start: start - prefix.length,
      end: end - prefix.length,
    };
  }
  return {
    value: value.slice(0, start) + prefix + selected + suffix + value.slice(end),
    start: start + prefix.length,
    end: end + prefix.length,
  };
}

export default function MessageEditor({ chatId, promptTemplate, value, onChange, files, onFiles, onSend, busy, onStop, stopping, runControls,
  autoFocus = false, label = 'Сообщение Codex', onExpand, contextCount = 0 }) {
  const textarea = useRef(null);
  const picker = useRef(null);
  const [preview, setPreview] = useState(false);
  const [attachmentError, setAttachmentError] = useState('');
  const compact = Boolean(onExpand);

  useEffect(() => {
    if (!compact) return;
    // The composer stays mounted when the expanded chat closes with Escape.
    textarea.current?.blur();
    setPreview(false);
  }, [compact]);

  useEffect(() => {
    const input = textarea.current;
    if (!autoFocus || !input) return;
    const document = input.ownerDocument;
    const start = performance.now();
    const initialFocus = document.activeElement;
    // Arrow keys navigate the tab strip until the user moves into the conversation.
    if (input.closest('.chat-tab') && initialFocus?.matches('[role="tab"]:focus-visible')) return;
    let frame;

    function focusEditor() {
      const active = document.activeElement;
      if (active === input || (active !== initialFocus && active !== document.body)) return;
      // React Flow hides newly mounted cards until it measures them.
      if (getComputedStyle(input).visibility === 'visible') input.focus({ preventScroll: true });
      if (document.activeElement !== input && performance.now() - start < 400) {
        frame = requestAnimationFrame(focusEditor);
      }
    }

    frame = requestAnimationFrame(focusEditor);
    return () => cancelAnimationFrame(frame);
  }, [autoFocus]);

  function applyFormat(format) {
    const input = textarea.current;
    if (!input) return;
    const result = formatSelection(value, input.selectionStart, input.selectionEnd, format);
    onChange(result.value);
    requestAnimationFrame(() => {
      if (textarea.current !== input) return;
      input.focus({ preventScroll: true });
      input.setSelectionRange(result.start, result.end);
    });
  }

  function togglePreview() {
    setPreview(!preview);
    if (preview) requestAnimationFrame(() => textarea.current?.focus({ preventScroll: true }));
  }

  function submit(event) {
    event.preventDefault();
    const text = value.trim();
    if ((!text && !files.length) || busy) return;
    if (preview) togglePreview();
    onSend(text);
  }

  function attach(newFiles) {
    onExpand?.();
    const next = [...files];
    let totalSize = next.reduce((size, file) => size + file.size, 0);
    let error = '';
    for (const file of newFiles) {
      if (next.some(item => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified)) continue;
      if (!acceptedImages.split(',').includes(file.type) && !/\.(?:png|jpe?g|gif|webp|avif)$/i.test(file.name)) {
        error = 'Поддерживаются PNG, JPEG, GIF, WebP и AVIF.';
      } else if (file.size === 0 || file.size > maxImageSize) {
        error = 'Размер одного изображения — до 8 МБ.';
      } else if (next.length >= 5 || totalSize + file.size > maxTotalSize) {
        error = 'До пяти изображений общим размером до 15 МБ.';
      } else {
        next.push(file);
        totalSize += file.size;
      }
    }
    setAttachmentError(error);
    if (next.length !== files.length) onFiles(next);
  }

  function inputKeyDown(event) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
      const format = formats.find(item => item.key === event.key.toLowerCase());
      if (format) {
        event.preventDefault();
        applyFormat(format);
        return;
      }
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form.requestSubmit();
    }
  }

  const template = promptTemplate && !value && !busy && !preview && (
    <button type="button" className="button editor-template" title="Вставить запрос" aria-label="Вставить запрос" onClick={() => {
      onChange(promptTemplate);
      onExpand?.();
      textarea.current?.focus({ preventScroll: true });
    }}>
      <ClipboardPaste size={14} aria-hidden="true" /><span><span>Вставить </span>запрос</span>
    </button>
  );
  return (
    <form className="message-editor nodrag nopan nowheel" onSubmit={submit}
      onClick={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
      onDragOver={event => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault();
      }}
      onDrop={event => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        event.stopPropagation();
        attach(event.dataTransfer.files);
      }}
      onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation(); }}>
      {!compact && files.length > 0 && <div className="editor-attachments">
        {files.map((file, index) => <Attachment key={file.name + file.lastModified} file={file}
          remove={() => {
            onFiles(files.filter((_, position) => position !== index));
            setAttachmentError('');
          }} />)}
      </div>}
      {attachmentError && <p className="editor-attachment-error" role="alert">{attachmentError}</p>}
      {!compact && template}
      {preview && !compact ? (
        <div className="editor-preview message-body" role="region" aria-label="Предпросмотр Markdown">
          {value.trim()
            ? <BoardMarkdown chatId={chatId}>{value}</BoardMarkdown>
            : <span className="editor-placeholder">Текст ещё не введён</span>}
        </div>
      ) : (
        <textarea ref={textarea} aria-label={label} placeholder="Написать Codex…" rows={compact ? 1 : 2}
          onFocus={onExpand}
          value={value} onChange={event => onChange(event.target.value)} onKeyDown={inputKeyDown}
          onPaste={event => {
            const images = [...event.clipboardData.files].filter(file => file.type.startsWith('image/'));
            if (!images.length) return;
            if (!event.clipboardData.getData('text/plain')) event.preventDefault();
            attach(images);
          }} />
      )}
      <div className="editor-actions">
        <div className="editor-tools" role="group" aria-label="Инструменты редактора">
          <input ref={picker} type="file" accept={acceptedImages} multiple hidden onChange={event => {
            attach(event.target.files);
            event.target.value = '';
          }} />
          <button type="button" className="editor-tool" title="Прикрепить изображение" aria-label="Прикрепить изображение"
            onClick={() => picker.current?.click()}><Paperclip size={15} strokeWidth={1.8} /></button>
          {compact ? <>
            {!files.length && template}
            {files.length > 0 && <button type="button" className="button editor-template" onClick={onExpand}>Вложения · {files.length}</button>}
            {contextCount > 0 && <button type="button" className="editor-context" onClick={onExpand}>Контекст · {contextCount}</button>}
          </> : <>
            <span className="editor-divider" aria-hidden="true" />
            {formats.map(({ Icon, ...format }) => (
              <button type="button" className="editor-tool" key={format.id} title={format.label}
                aria-label={format.label} disabled={preview} onMouseDown={event => event.preventDefault()}
                onClick={() => applyFormat(format)}>
                <Icon size={15} strokeWidth={1.8} />
              </button>
            ))}
            <span className="editor-divider" aria-hidden="true" />
            <button type="button" className="editor-tool" title={preview ? 'Редактировать' : 'Предпросмотр'}
              aria-label="Предпросмотр" aria-pressed={preview} onClick={togglePreview}>
              {preview ? <Pencil size={14} strokeWidth={1.8} /> : <Eye size={16} strokeWidth={1.8} />}
            </button>
          </>}
        </div>
        {runControls}
        {onStop ? (
          <button type="button" className="editor-send editor-stop" title="Остановить ответ" aria-label="Остановить ответ"
            onClick={onStop} disabled={stopping}><Square size={13} fill="currentColor" /></button>
        ) : (
          <button type="submit" className="editor-send" title={busy ? 'Codex отвечает' : 'Отправить (Enter)'}
            aria-label="Отправить" disabled={(!value.trim() && !files.length) || Boolean(busy)}>
            <ArrowUp size={17} strokeWidth={2.2} />
          </button>
        )}
      </div>
    </form>
  );
}
