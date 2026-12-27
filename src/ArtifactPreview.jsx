import { memo, useEffect, useRef, useState } from 'react';
import { api } from './board.js';
import BoardMarkdown from './BoardMarkdown.jsx';

export function useArtifact(id, markdownFile, revision, enabled = true) {
  const [result, setResult] = useState(null);
  const key = JSON.stringify([id, markdownFile, revision]);

  useEffect(() => {
    if (!enabled) return;
    let requestVersion = 0;
    const encodedId = encodeURIComponent(id);
    const endpoint = markdownFile ? '/nodes/' + encodedId + '/markdown' : '/chat/' + encodedId + '/artifact';

    function load() {
      const request = ++requestVersion;
      api(endpoint).then(
        artifact => {
          if (request === requestVersion) {
            setResult({ key, artifact, error: null, imageRevision: request });
          }
        },
        problem => {
          if (request === requestVersion) setResult({ key, artifact: null, error: problem.message });
        },
      );
    }

    load();
    window.addEventListener('focus', load);
    return () => {
      requestVersion++;
      window.removeEventListener('focus', load);
    };
  }, [id, markdownFile, key, enabled]);

  return result?.key === key ? result : { artifact: null, error: null };
}

export const NoteOverview = memo(function NoteOverview({ id, markdown, error, heading, openNote }) {
  const [overflowing, setOverflowing] = useState(false);
  const preview = useRef(null);
  const content = useRef(null);

  useEffect(() => {
    const viewport = preview.current;
    const observer = new ResizeObserver(() => {
      setOverflowing(viewport.scrollHeight > viewport.clientHeight + 1);
    });
    observer.observe(viewport);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, []);

  function keepInteractiveClicks(event) {
    if (event.target.closest('a, button, input')) event.stopPropagation();
  }

  return (
    <div className={`artifact-preview canvas-markdown-preview message-body note-overview nodrag${overflowing ? ' note-overview-overflow' : ''}`}
      ref={preview} tabIndex={0} role="region" aria-label="Предпросмотр Markdown"
      onClick={keepInteractiveClicks} onDoubleClick={keepInteractiveClicks}>
      <div className="note-overview-content" ref={content}>
        {error ? <p role="alert">{error}</p> : markdown === null
          ? <p role="status">Открываем Markdown…</p>
          : markdown.trim() || heading
            ? <BoardMarkdown markdownId={id} onOpenNote={openNote ? reference => openNote(id, reference) : undefined}>{markdown}</BoardMarkdown>
            : <p className="artifact-preview-empty">Пустая заметка</p>}
      </div>
    </div>
  );
});

export default memo(function ArtifactPreview({ id, openNote }) {
  const { artifact, error } = useArtifact(id, false);

  return (
    <div className="artifact-preview canvas-markdown-preview message-body nodrag nopan nowheel"
      tabIndex={0} role="region" aria-label="Предпросмотр Markdown" onClick={event => event.stopPropagation()}>
      {error ? <p role="alert">{error}</p> : artifact
        ? <BoardMarkdown chatId={id} onOpenNote={openNote ? reference => openNote(id, reference) : undefined}>{artifact.markdown}</BoardMarkdown>
        : <p role="status">Открываем Markdown…</p>}
    </div>
  );
});
