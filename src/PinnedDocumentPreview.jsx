import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { SpreadsheetPreview } from './Spreadsheet.jsx';
import { isSpreadsheet } from './spreadsheets.js';

function useContent(path, request, revision) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const content = await request(path, signal);
        if (!signal.aborted) setResult({ path, content });
      } catch (error) {
        if (!signal.aborted) setResult({ path, error: error.message });
      }
    }
    load();
    return () => controller.abort();
  }, [path, request, revision]);
  return result?.path === path ? result : null;
}

function Status({ children, error = false }) {
  return <p className="pinned-document-preview-status" role={error ? 'alert' : 'status'}>{children}</p>;
}

function Workbook({ node, request, revision }) {
  const [index, setIndex] = useState(0);
  const result = useContent('/spreadsheets/' + encodeURIComponent(node.id) + '?preview=1', request, revision);
  if (!result) return <Status>Загружаем таблицу…</Status>;
  if (result.error) return <Status error>{result.error}</Status>;
  const { sheets } = result.content;
  const sheetIndex = Math.min(index, sheets.length - 1);
  const sheet = sheets[sheetIndex];
  if (!sheet) return <Status>В книге нет листов.</Status>;
  return <>
    <label className="pinned-document-preview-toolbar">
      Лист
      <select value={sheetIndex} onChange={event => setIndex(Number(event.target.value))}>
        {sheets.map(({ name }, i) => <option key={i} value={i}>{name}</option>)}
      </select>
    </label>
    <div className="pinned-document-preview-sheet" tabIndex={0} role="region" aria-label="Ячейки A1–H8">
      <SpreadsheetPreview sheet={sheet} accessible />
    </div>
  </>;
}

function Slides({ node, request, resource, revision }) {
  const base = '/presentations/' + encodeURIComponent(node.id);
  const result = useContent(base, request, revision);
  const [page, setPage] = useState(1);
  const [failed, setFailed] = useState(null);
  if (!result) return <Status>Загружаем презентацию…</Status>;
  if (result.error) return <Status error>{result.error}</Status>;
  const { count, version } = result.content;
  if (!count) return <Status>В презентации нет слайдов.</Status>;
  const current = Math.min(page, count);
  const query = new URLSearchParams({ v: version, preview: '1' });
  const src = resource(base + '/' + current + '?' + query);
  return <>
    <div className="pinned-document-preview-toolbar">
      <button type="button" className="icon-btn" aria-label="Предыдущий слайд" title="Предыдущий слайд"
        disabled={current <= 1} onClick={() => setPage(current - 1)}><ChevronLeft size={17} aria-hidden="true" /></button>
      <span aria-live="polite">{current} / {count}</span>
      <button type="button" className="icon-btn" aria-label="Следующий слайд" title="Следующий слайд"
        disabled={current >= count} onClick={() => setPage(current + 1)}><ChevronRight size={17} aria-hidden="true" /></button>
    </div>
    {failed?.src === src && failed.revision === revision
      ? <Status error>Не удалось загрузить слайд.</Status>
      : <img className="pinned-document-preview-slide" src={src} alt={`Слайд ${current} из ${count}`}
        draggable={false} onError={() => setFailed({ src, revision })} />}
  </>;
}

export default function PinnedDocumentPreview({ node, request, resource, revision }) {
  return <div className="pinned-document-preview">
    {isSpreadsheet(node) ? <Workbook key={node.id} node={node} request={request} revision={revision} />
      : <Slides key={node.id} node={node} request={request} resource={resource} revision={revision} />}
  </div>;
}
