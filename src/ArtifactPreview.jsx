import { useEffect, useState } from 'react';
import { api } from './board.js';
import BoardMarkdown from './BoardMarkdown.jsx';

export default function ArtifactPreview({ id, markdownFile = false, openNote }) {
  const [artifact, setArtifact] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let revision = 0;
    const encodedId = encodeURIComponent(id);
    const endpoint = markdownFile ? '/nodes/' + encodedId + '/markdown' : '/chat/' + encodedId + '/artifact';

    function load() {
      const request = ++revision;
      api(endpoint).then(
        result => {
          if (request === revision) {
            setArtifact(result);
            setError(null);
          }
        },
        problem => { if (request === revision) setError(problem.message); },
      );
    }

    load();
    window.addEventListener('focus', load);
    return () => {
      revision++;
      window.removeEventListener('focus', load);
    };
  }, [id, markdownFile]);

  return (
    <div className="artifact-preview canvas-markdown-preview message-body nodrag nopan nowheel"
      tabIndex={0} role="region" aria-label="Предпросмотр Markdown" onClick={event => event.stopPropagation()}>
      {error ? <p role="alert">{error}</p> : artifact
        ? <BoardMarkdown chatId={markdownFile ? undefined : id} markdownId={markdownFile ? id : undefined}
          onOpenNote={openNote ? reference => openNote(id, reference) : undefined}>{artifact.markdown}</BoardMarkdown>
        : <p role="status">Открываем Markdown…</p>}
    </div>
  );
}
