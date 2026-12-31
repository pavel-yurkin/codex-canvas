import { useCallback, useEffect, useRef, useState } from 'react';
import { LocateFixed, Redo2, RefreshCw, Save, Table2, Undo2 } from 'lucide-react';
import { isWindows } from './platform.js';
import { useSpreadsheet } from './spreadsheet-store.js';
import SheetGrid from './SheetGrid.jsx';

export default function SpreadsheetTab({ node, focused, onLocate, inline = false, initialCell }) {
  const [doc, state] = useSpreadsheet(node.id);
  const { book, loading, saving, saveFailed, error, index, changes, past, future, savedPast, savedFuture } = state;
  const [editing, setEditing] = useState(false);
  const [resumeSave, setResumeSave] = useState(null);
  const [fillToolbar, setFillToolbar] = useState(null);
  const dialog = useRef(null);
  const busy = loading || saving;
  const dirty = Boolean(changes.length);
  const saveStatus = saving ? 'Автосохранение…' : saveFailed ? 'Не сохранено' : dirty ? 'Автосохранение…' : 'Сохранено';
  const setSheet = useCallback(index => {
    if (doc.state.index !== index) doc.update({ index });
  }, [doc]);
  useEffect(() => { if (!doc.state.initialized) doc.load(); }, [doc]);
  useEffect(() => {
    if (!resumeSave) return;
    const modal = dialog.current;
    modal.showModal();
    return () => { modal.close(); resumeSave(); };
  }, [resumeSave]);
  useEffect(() => {
    if (!focused) return;
    function keys(event) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.isComposing || event.defaultPrevented ||
          event.target.closest?.('.pinned-panel') ||
          document.querySelector('dialog[open], [aria-modal="true"]')) return;
      const code = event.code || ('Key' + event.key.toUpperCase());
      if (code === 'KeyS' && !event.shiftKey) {
        event.preventDefault();
        doc.save();
      } else if (code === 'KeyZ' && !event.target.closest?.('input, textarea:not(.sheet-keys)')) {
        event.preventDefault();
        doc.history(event.shiftKey);
      }
    }
    window.addEventListener('keydown', keys, true);
    return () => window.removeEventListener('keydown', keys, true);
  }, [doc, focused]);

  function refresh() {
    doc.commit();
    if (doc.state.changes.length) {
      const resume = doc.pauseAutosave();
      setResumeSave(() => resume);
    }
    else doc.load();
  }
  return <section className={`spreadsheet-tab${inline ? ' spreadsheet-tab-on-card' : ''}`} aria-label={node.title}>
    <header className="spreadsheet-actions">
      {!inline && <>
        <div className="spreadsheet-heading">
          <Table2 size={17} aria-hidden="true" />
          <strong title={node.path}>{node.title}</strong>
          <div ref={setFillToolbar} />
        </div>
        <button type="button" className="icon-btn" title="На канвас" aria-label="На канвас" onClick={onLocate}>
          <LocateFixed size={16} />
        </button>
      </>}
      <button type="button" className="icon-btn" title="Обновить таблицу" aria-label="Обновить таблицу" disabled={busy} onClick={refresh}>
        <RefreshCw size={15} />
      </button>
      {book && <>
        <button className="icon-btn" title={isWindows ? 'Отменить правку (Ctrl+Z)' : 'Отменить правку (⌘Z)'} aria-label="Отменить правку"
          disabled={busy || !(past.length || editing || (!dirty && savedPast.length))} onClick={() => doc.history(false)}><Undo2 size={16} /></button>
        <button className="icon-btn" title={isWindows ? 'Повторить правку (Ctrl+Shift+Z)' : 'Повторить правку (⇧⌘Z)'} aria-label="Повторить правку"
          disabled={busy || !(future.length || (!dirty && savedFuture.length))} onClick={() => doc.history(true)}><Redo2 size={16} /></button>
        <button className="button primary" disabled={busy || (!dirty && !editing)} aria-label="Сохранить XLSX"
          title={isWindows ? 'Сохранить XLSX (Ctrl+S)' : 'Сохранить XLSX (⌘S)'} onClick={doc.save}>
          <Save size={14} /><span>{inline ? saveStatus : saving ? 'Сохраняем…' : 'Сохранить XLSX'}</span>
        </button>
      </>}
    </header>
    {error && <div role="alert" className="spreadsheet-error">{error}</div>}
    {book ? <>
      {!inline && <div className="spreadsheet-hint" role="status">
        {loading ? 'Обновляем…' : <>
          {dirty && <>Изменено ячеек · {changes.length} · </>}
          <span>{saveStatus}</span> · XLSX · Поддерживаемые формулы пересчитываются сразу.
        </>}
      </div>}
      <SheetGrid ref={doc.registerGrid} viewId={node.id} sheets={book.sheets} changes={changes} onChange={doc.edit}
        onEditingChange={setEditing} readOnly={loading || saving === 'revision'} fillToolbar={fillToolbar}
        initialSheet={index} initialCell={initialCell} onSheetChange={setSheet} focused={focused} />
    </> : <div className="spreadsheet-empty">
      <Table2 size={33} />
      {loading ? 'Открываем таблицу…' : 'Не удалось открыть таблицу.'}
    </div>}
    {resumeSave && <dialog ref={dialog} className="name-dialog sheet-dialog" onCancel={() => setResumeSave(null)}>
      <h2>Сбросить правки?</h2>
      <p>Таблица загрузится заново. Несохранённые изменения пропадут.</p>
      <div className="dialog-actions">
        <button className="button outline" onClick={() => setResumeSave(null)}>Отмена</button>
        <button className="button danger" onClick={() => { doc.load({ discard: true }); setResumeSave(null); }}>Сбросить и обновить</button>
      </div>
    </dialog>}
  </section>;
}
