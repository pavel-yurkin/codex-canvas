import { lazy, Suspense, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { Bold, Check, ChevronRight, CircleAlert, CircleDot, Code, FileText, Heading2, Italic, Link2, List,
  LoaderCircle, MessageSquarePlus, Quote, Save, Table2 } from 'lucide-react';
import { formatSelection } from './MessageEditor.jsx';
import { api } from './board.js';
import { createMarkdownAutosave, hasChanges } from './markdown-autosave.js';
import { readViewState, saveViewState } from './view-state.js';
import './markdown-editor.css';

const formats = [
  { id: 'heading', label: 'Заголовок', Icon: Heading2 },
  { id: 'bold', label: 'Полужирный', Icon: Bold, marker: '**', key: 'b' },
  { id: 'italic', label: 'Курсив', Icon: Italic, marker: '*', key: 'i' },
  { id: 'list', label: 'Список', Icon: List },
  { id: 'quote', label: 'Цитата', Icon: Quote },
  { id: 'code', label: 'Код', Icon: Code },
  { id: 'link', label: 'Ссылка', Icon: Link2, key: 'k' },
];
const MarkdownInput = lazy(() => import('./MarkdownInput.jsx'));

function endpoint(id) {
  return '/markdown/' + encodeURIComponent(id);
}

function insertFormat(source, start, end, format) {
  if (format.id === 'link') {
    const text = source.slice(start, end) || 'текст';
    const replacement = '[' + text + '](https://)';
    return {
      value: source.slice(0, start) + replacement + source.slice(end),
      start: start + text.length + 3,
      end: start + replacement.length - 1,
    };
  }
  if (format.id !== 'heading' && format.id !== 'quote') {
    return formatSelection(source, start, end, format);
  }
  const firstLine = start === 0 ? 0 : source.lastIndexOf('\n', start - 1) + 1;
  const nextLine = source.indexOf('\n', end);
  const lastLine = nextLine < 0 ? source.length : nextLine;
  const lines = source.slice(firstLine, lastLine).split('\n');
  const marker = format.id === 'heading' ? '## ' : '> ';
  const marked = lines.every(line => line.startsWith(marker));
  const replacement = lines.map(line => {
    if (marked) return line.slice(marker.length);
    if (format.id === 'heading') return marker + line.replace(/^#{1,6}\s+/, '');
    return line.startsWith(marker) ? line : marker + line;
  }).join('\n');
  return {
    value: source.slice(0, firstLine) + replacement + source.slice(lastLine),
    start: end === start ? firstLine + replacement.length : firstLine,
    end: firstLine + replacement.length,
  };
}

function PendingChange({ action, title, entry, onCancel, onDiscard, onConfirm }) {
  const dialog = useRef(null);
  const closing = action === 'close';
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog className="md-editor-dialog" ref={dialog} aria-labelledby="md-editor-dialog-title"
      onCancel={event => {
        event.preventDefault();
        if (!entry?.saving && !entry?.loading) onCancel();
      }}>
      <h2 id="md-editor-dialog-title">{closing ? 'Сохранить изменения?' : 'Загрузить версию с диска?'}</h2>
      <p>{closing ? 'В файле есть несохранённые изменения.' : 'Текущие правки в редакторе будут заменены содержимым файла.'}</p>
      <p className="md-editor-dialog-file">{title}</p>
      {entry?.error && <p className="md-editor-error-text" role="alert">{entry.error}</p>}
      <div className="md-editor-dialog-actions">
        <button type="button" className="button outline" onClick={onCancel} autoFocus disabled={entry?.saving || entry?.loading}>Отмена</button>
        {closing && (
          <button type="button" className="button md-editor-discard" onClick={onDiscard} disabled={entry?.saving}>
            Закрыть без сохранения
          </button>
        )}
        <button type="button" className="button primary" onClick={onConfirm} disabled={entry?.saving || entry?.loading}>
          {closing ? entry?.saving ? 'Сохраняем…' : 'Сохранить и закрыть' : entry?.loading ? 'Загружаем…' : 'Загрузить'}
        </button>
      </div>
    </dialog>
  );
}

function DocumentBacklinks({ links, status, open, onToggle, onOpen }) {
  const ready = status === 'ready';
  const message = status === 'error'
    ? links.length ? 'Не удалось обновить обратные ссылки.' : 'Не удалось загрузить обратные ссылки.'
    : !ready ? 'Ищем обратные ссылки…'
      : links.length ? '' : 'Пока нет заметок, которые ссылаются на этот файл.';
  return (
    <details className="md-editor-backlinks" open={open} onToggle={event => {
      const expanded = event.currentTarget.open;
      if (expanded !== open) onToggle(expanded);
    }}>
      <summary>
        <ChevronRight className="md-editor-backlinks-chevron" size={14} aria-hidden="true" />
        <span>Обратные ссылки</span>
        {ready && <span className="md-editor-backlinks-count">{links.length}</span>}
      </summary>
      {links.length > 0 && (
        <ul className="md-editor-backlinks-list" aria-label="Заметки со ссылками на этот файл">
          {links.map(({ id, title, path }) => (
            <li key={id}>
              <button type="button" className="md-editor-backlink" title={path ?? title} onClick={() => onOpen(id)}>
                <FileText size={14} aria-hidden="true" />
                <span className="md-editor-backlink-title">{title}</span>
                {path && <span className="md-editor-backlink-path">{path}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {message && <p className="md-editor-backlinks-message" role="status">{message}</p>}
    </details>
  );
}

function MarkdownDocument({ document, entry, inline, focused, noteLinks, backlinks, backlinksStatus, onOpenBacklink,
  onChange, onSave, onReload, onRetry }) {
  const editor = useRef(null);
  const ready = entry?.ready;
  const raw = Boolean(entry?.raw);
  const backlinksOpen = entry?.backlinksOpen !== false;
  useEffect(() => {
    if (ready) saveViewState('markdown-view', document.id, raw || !backlinksOpen ? { raw, backlinksOpen } : null);
  }, [ready, document.id, raw, backlinksOpen]);
  const dirty = hasChanges(entry);
  const busy = entry?.loading || entry?.saving;
  const status = entry?.saving ? 'Сохраняем…' : entry?.loading ? 'Загружаем…'
    : dirty ? entry.error ? 'Не сохранено' : 'Автосохранение…' : ready ? 'Сохранено' : '';
  const StatusIcon = entry?.saving || (inline && entry?.loading) ? LoaderCircle
    : !dirty && ready ? Check : inline && dirty ? entry.error ? CircleAlert : CircleDot : null;
  const path = (document.kind === 'chat' ? document.artifactPath : document.path) ?? entry?.path;

  return (
    <section className={inline ? 'md-editor md-editor-inline' : 'md-editor'}
      aria-label={'Редактор Markdown «' + document.title + '»'}>
      <div className="md-editor-toolbar">
        <div className="md-editor-formats" role="group" aria-label="Форматирование Markdown">
          {formats.map(({ Icon, ...format }) => (
            <button type="button" className="md-editor-tool" key={format.id} title={format.label}
              aria-label={format.label} disabled={!ready || entry.loading}
              onMouseDown={event => event.preventDefault()} onClick={() => editor.current?.format(format)}>
              <Icon size={16} strokeWidth={1.8} aria-hidden="true" />
            </button>
          ))}
          <button type="button" className="md-editor-tool" title="Вставить таблицу" aria-label="Вставить таблицу"
            disabled={!ready || entry.loading} onMouseDown={event => event.preventDefault()}
            onClick={() => editor.current?.insertTable()}>
            <Table2 size={16} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
        {!inline && ready && !document.hidden && document.kind === 'markdown' && !document.id.startsWith('file-') &&
          <button type="button" className="button outline md-discuss" aria-label="Обсудить с Codex"
            title="Открыть чат рядом с заметкой и передать её в контекст" disabled={entry.loading}
            onClick={() => noteLinks.discuss(document.id)}>
            <MessageSquarePlus size={15} /><span>Обсудить</span>
          </button>}
        <button type="button" className="button outline md-editor-markup" aria-label="Разметка" aria-pressed={raw}
          title={raw ? 'Показать живое форматирование' : 'Показать всю разметку'}
          onMouseDown={event => event.preventDefault()} onClick={() => onChange({ raw: !raw })} disabled={!ready}>
          <Code size={15} strokeWidth={1.8} aria-hidden="true" /><span>Разметка</span>
        </button>
        <button type="button" className="button primary md-editor-save"
          title="Сохранить (Ctrl/⌘ + S)" aria-label="Сохранить Markdown" disabled={!dirty || busy} onClick={onSave}>
          {entry?.saving ? <LoaderCircle className="md-editor-spin" size={15} /> : <Save size={15} />}
          <span>Сохранить</span>
        </button>
      </div>
      {entry?.error && (
        <div className="md-editor-error" role="alert">
          <p>{entry.error}</p>
          <button type="button" className="button outline" onClick={onReload}>Загрузить с диска</button>
        </div>
      )}
      {ready ? (
        <Suspense fallback={<p className="md-editor-placeholder md-editor-load" role="status">Открываем редактор…</p>}>
          <MarkdownInput ref={editor} id={document.id} chat={document.kind === 'chat'}
            session={entry.editorSession} raw={raw} readOnly={entry.loading} autoFocus={inline && focused}
            formats={formats} transform={insertFormat} noteLinks={noteLinks} onChange={draft => onChange({ draft })} />
        </Suspense>
      ) : (
        <div className="md-editor-placeholder md-editor-load">
          {entry?.loadError ? (
            <><p role="alert">{entry.loadError}</p><button type="button" className="button outline" onClick={onRetry}>Повторить</button></>
          ) : <p role="status">Открываем файл…</p>}
        </div>
      )}
      {!inline && ready && onOpenBacklink && (
        <DocumentBacklinks links={backlinks} status={backlinksStatus} open={backlinksOpen}
          onToggle={backlinksOpen => onChange({ backlinksOpen })} onOpen={onOpenBacklink} />
      )}
      <footer className="md-editor-status">
        {path && <span className="md-editor-path" title={path}><FileText size={13} /><span>{path}</span></span>}
        <span className="md-editor-file-status" role="status" data-dirty={dirty} title={inline ? status : undefined}>
          {StatusIcon && <StatusIcon size={StatusIcon === Check ? 14 : 13}
            className={StatusIcon === LoaderCircle ? 'md-editor-spin' : undefined} aria-hidden="true" />}
          <span>{status}</span>
        </span>
      </footer>
    </section>
  );
}

export default function MarkdownEditor({ documents, activeIds, focusedId, retainedId, noteLinks, backlinksById, backlinksStatus,
  onOpenBacklink, onClose, onSaved, savedDrafts, workspaceSwitchRef, children }) {
  const [entries, setEntries] = useState(() => new Map((savedDrafts ?? []).map(([id, entry]) => [
    id, { ...entry, ready: true, editorSession: { markdown: entry.draft } },
  ])));
  const [pending, setPending] = useState(null);
  const requests = useRef(new Map());
  const closing = useRef(false);
  const switchingWorkspace = useRef(false);
  const documentsById = new Map(documents.map(document => [document.id, document]));
  const hasDrafts = [...entries.values()].some(entry => entry.saving || hasChanges(entry));

  // The next write or workspace snapshot may run before React renders the last
  // response. Keep its file version and the current draft available immediately.
  const latest = useRef(entries);
  const savedCallback = useRef(onSaved);
  const retained = useRef(retainedId);
  useLayoutEffect(() => { savedCallback.current = onSaved; }, [onSaved]);
  useLayoutEffect(() => { retained.current = retainedId; }, [retainedId]);
  const patch = useCallback((id, change) => {
    const next = new Map(latest.current);
    if (change === null) next.delete(id);
    else {
      const previous = next.get(id) ?? {};
      next.set(id, { ...previous, ...(typeof change === 'function' ? change(previous) : change) });
    }
    latest.current = next;
    setEntries(next);
  }, []);
  const [autosave] = useState(() => createMarkdownAutosave({
    entries: () => latest.current,
    patch,
    write: (id, body) => api(endpoint(id), 'PUT', body),
    onSaved: (id, updated) => savedCallback.current?.(id, updated),
  }));
  useEffect(() => autosave.clear, [autosave]);

  function draftTitle(id) {
    const entry = entries.get(id);
    return hasChanges(entry) ? entry.path?.split('/').at(-1) ?? 'Черновик' : null;
  }

  const load = useCallback(async (id, replace = false) => {
    if (requests.current.has(id)) return;
    const request = Symbol();
    requests.current.set(id, request);
    const view = !latest.current.has(id) && readViewState('markdown-view', id);
    patch(id, {
      ...(view && { raw: view.raw === true, backlinksOpen: view.backlinksOpen !== false }),
      loading: true, error: '', loadError: '',
    });
    try {
      const { path, markdown, version } = await api(endpoint(id));
      if (requests.current.get(id) !== request) return;
      patch(id, {
        ready: true, loading: false, draft: markdown, saved: markdown, path, version,
        editorSession: { markdown },
      });
      if (replace) setPending(null);
    } catch (problem) {
      if (requests.current.get(id) !== request) return;
      patch(id, entry => ({ loading: false, [entry.ready ? 'error' : 'loadError']: problem.message }));
    } finally {
      if (requests.current.get(id) === request) requests.current.delete(id);
    }
  }, [patch]);

  useImperativeHandle(workspaceSwitchRef, () => ({
    drafts() {
      return [...latest.current].filter(([, entry]) => hasChanges(entry)).map(([id, entry]) => {
        const { saved, path, version, raw, backlinksOpen, error } = entry;
        const draft = entry.editorSession?.markdown ?? entry.draft;
        return [id, { saved, draft, path, version, raw, backlinksOpen, error }];
      });
    },
    isSaving: autosave.isSaving,
    flush: autosave.flush,
    refresh(ids) {
      // A server-generated link invalidates the note version. Reload only clean
      // sessions and supersede any older, still pending read of the same file.
      for (const id of ids) {
        const entry = latest.current.get(id);
        if (!entry || entry.saving || hasChanges(entry)) continue;
        requests.current.delete(id);
        load(id);
      }
    },
    allowNavigation: () => {
      switchingWorkspace.current = true;
      autosave.clear();
    },
  }), [autosave, load]);

  useEffect(() => {
    // A summary can turn back into a live chat without closing its tab.
    // Drop the previous file and any pending read before this ID is used again.
    for (const [id, entry] of entries) {
      if (!documentsById.has(id) && !hasChanges(entry) && !entry.saving) forgetDocument(id);
      else if (pending?.id === id || switchingWorkspace.current) autosave.cancel(id);
      else autosave.schedule(id);
    }
    for (const id of activeIds) {
      if (documentsById.has(id) && !entries.has(id)) load(id);
    }
  });

  useEffect(() => {
    if (!hasDrafts) return;
    function keepDrafts(event) {
      if (switchingWorkspace.current) return;
      event.preventDefault();
      event.returnValue = '';
    }
    function saveWhenHidden() {
      if (document.hidden && !switchingWorkspace.current && !pending) autosave.flush();
    }
    window.addEventListener('beforeunload', keepDrafts);
    document.addEventListener('visibilitychange', saveWhenHidden);
    return () => {
      window.removeEventListener('beforeunload', keepDrafts);
      document.removeEventListener('visibilitychange', saveWhenHidden);
    };
  }, [autosave, hasDrafts, pending]);

  function forgetDocument(id) {
    requests.current.delete(id);
    autosave.cancel(id);
    if (latest.current.has(id)) patch(id, null);
  }

  function close(id) {
    // Closing a background tab keeps the Markdown session open on the canvas.
    if (retained.current !== id) forgetDocument(id);
    onClose(id);
  }

  // Save before closing. If a write fails, ask about each unsaved file in turn.
  async function closeNext(ids) {
    if (closing.current) return;
    closing.current = true;
    try {
      for (const [index, id] of ids.entries()) {
        const entry = latest.current.get(id);
        if (retained.current !== id && (entry?.saving || (hasChanges(entry) && !entry.error))) await autosave.save(id);
        if (retained.current !== id && hasChanges(latest.current.get(id))) {
          autosave.cancel(id);
          setPending({ action: 'close', id, remaining: ids.slice(index + 1) });
          return;
        }
        close(id);
      }
      setPending(null);
    } finally {
      closing.current = false;
    }
  }

  function requestClose(ids) {
    if (!pending) closeNext(Array.isArray(ids) ? ids : [ids]);
  }

  function confirmClose(id) {
    close(id);
    closeNext(pending.remaining);
  }

  async function saveAndClose(id) {
    await autosave.save(id);
    if (!hasChanges(latest.current.get(id))) confirmClose(id);
  }

  useEffect(() => {
    if (!focusedId || !activeIds.includes(focusedId) || !documentsById.has(focusedId)) return;
    function handleSave(event) {
      if (event.isComposing || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey
        || event.target.closest?.('.pinned-panel')
        || event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      if (!pending) autosave.save(focusedId);
    }
    window.addEventListener('keydown', handleSave);
    return () => window.removeEventListener('keydown', handleSave);
  });

  function renderDocument(id, { inline = false, focused = false } = {}) {
    const title = draftTitle(id);
    const document = documentsById.get(id) ?? (title && { id, title, kind: 'markdown', path: entries.get(id).path });
    if (!document) return <p className="md-editor-placeholder md-editor-load" role="status">Открываем вкладку…</p>;
    return (
      <MarkdownDocument key={id} document={document} entry={entries.get(id)} inline={inline} focused={focused}
        noteLinks={noteLinks}
        backlinks={backlinksById?.get(id) ?? []} backlinksStatus={backlinksStatus} onOpenBacklink={onOpenBacklink}
        onChange={change => patch(id, change)} onSave={() => autosave.save(id)}
        onReload={() => setPending({ action: 'reload', id })} onRetry={() => load(id)} />
    );
  }

  return (
    <>
      {children({
        renderDocument,
        requestClose,
        draftTitle,
        isDirty: id => hasChanges(entries.get(id)),
        isSaving: id => Boolean(entries.get(id)?.saving),
      })}
      {pending && (
        <PendingChange action={pending.action} title={documentsById.get(pending.id)?.title ?? draftTitle(pending.id)}
          entry={entries.get(pending.id)} onCancel={() => setPending(null)} onDiscard={() => confirmClose(pending.id)}
          onConfirm={() => pending.action === 'close' ? saveAndClose(pending.id) : load(pending.id, true)} />
      )}
    </>
  );
}
