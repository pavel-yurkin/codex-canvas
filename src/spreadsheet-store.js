import { useSyncExternalStore } from 'react';
import { api } from './board.js';
import { workspaceId } from './workspace-api.js';
import { readViewState } from './view-state.js';
import { changesCellContent, keyFor, maxChanges, maxCols, maxRows } from './sheet-grid.js';
import { maxSpreadsheetSaveBytes, spreadsheetAutosaveDelay } from './spreadsheets.js';

// Inactive tabs are unmounted by WorkspaceView. Keep a single edit history per
// open book so that moving or splitting a tab never loses the current edit.
const documents = new Map();
const listeners = new Set();
const subscribe = callback => { listeners.add(callback); return () => listeners.delete(callback); };
let revision = 0;
const snapshot = () => revision;
export function useSpreadsheetStatus() {
  useSyncExternalStore(subscribe, snapshot);
}
function changed() {
  revision++;
  for (const listener of listeners) listener();
}

const clean = {
  changes: [], past: [], future: [], savedPast: [], savedFuture: [],
  error: '', saveFailed: false, saving: false, loading: false,
};
const pushHistory = (stack, entry) => [...stack.slice(-39), entry];
function keyOf(edit) {
  if (edit.height !== undefined) return `${edit.sheet}:row:${edit.row}`;
  if (edit.width !== undefined) return `${edit.sheet}:col:${edit.col}`;
  return edit.sheet * maxRows * maxCols + keyFor(edit.row, edit.col);
}
const oversizedSave = body => new Blob([JSON.stringify(body)]).size > maxSpreadsheetSaveBytes;
function unwrittenChanges(changes, sent) {
  return changes.flatMap(edit => {
    const written = sent.get(keyOf(edit));
    if (!written) return [edit];
    if (edit.height !== undefined || edit.width !== undefined) {
      return edit.height === written.height && edit.width === written.width ? [] : [edit];
    }
    const { sheet, row, col, value, image, fill } = edit;
    const changedContent = value !== written.value || image !== written.image;
    const changedFill = fill !== written.fill;
    return changedContent || changedFill ? [{ sheet, row, col,
      ...(changedContent && { value, ...(image !== undefined && { image }) }),
      ...(changedFill && { fill }),
    }] : [];
  });
}
function isDirty(state) {
  return Boolean(state?.changes.length || state?.saving);
}
export function sheetDirty(id) {
  return isDirty(documents.get(id)?.state);
}
export function sheetSaving(id) {
  return Boolean(documents.get(id)?.state.saving);
}
export function checkSheets(ids = documents.keys()) {
  // An earlier dirty tab must not prevent the focused editor from committing
  // its last keystrokes to the session before a reload.
  let dirty = false;
  for (const id of ids) {
    const doc = documents.get(id);
    doc?.commit();
    if (sheetDirty(id) || doc?.hasPendingImages()) dirty = true;
  }
  if (dirty) throw new Error('В таблице есть правки. Сохрани их или отмени перед закрытием.');
}
export function releaseSheets(openIds) {
  for (const [id, doc] of documents) {
    if (!openIds.has(id) && !isDirty(doc.state)) {
      documents.delete(id);
      changed();
    }
  }
}

export function refreshOpenSheets(ids) {
  for (const id of ids) documents.get(id)?.refresh();
}

export async function flushSheets(ids) {
  await Promise.all(ids.map(async id => {
    const doc = documents.get(id);
    if (!doc) return;
    await doc.flush();
    if (isDirty(doc.state) || doc.hasPendingImages()) {
      throw new Error(doc.state.error || 'Дождись сохранения таблицы.');
    }
  }));
}

function createDocument(id) {
  const events = new Set();
  const grids = new Set();
  const path = '/spreadsheets/' + id;
  const key = 'orbiwise:sheet:' + workspaceId + ':' + id;
  let draftTimer;
  let saveTimer;
  let writeRequest;
  let draftWrite;
  let savePauses = 0;
  let pendingRefresh = false;
  function flushRefresh() {
    if (!pendingRefresh) return;
    pendingRefresh = false;
    if (documents.get(id) === doc) doc.refresh();
  }
  function writeDraft() {
    clearTimeout(draftTimer);
    draftTimer = undefined;
    const { book, changes } = doc.state;
    try {
      if (changes.length) sessionStorage.setItem(key, JSON.stringify({ version: book.version, changes }));
      else sessionStorage.removeItem(key);
    } catch { /* The in-memory draft and navigation guard are still active. */ }
  }
  function scheduleSave() {
    clearTimeout(saveTimer);
    const { changes, loading, saving, saveFailed } = doc.state;
    if (!changes.length || loading || saving || saveFailed || savePauses) return;
    saveTimer = setTimeout(() => {
      if (Array.from(grids).some(grid => grid.hasPendingEdit() || grid.hasPendingImages())) scheduleSave();
      else saveDraft();
    }, spreadsheetAutosaveDelay);
  }
  function write(input, saved) {
    clearTimeout(saveTimer);
    doc.update({ saving: draftWrite ? 'changes' : 'revision', error: '' });
    writeRequest = api(path, 'PUT', input).then(book => {
      const state = saved(book.version);
      draftWrite = undefined;
      doc.update({ saving: false, saveFailed: false, error: '', book, ...state });
    }).catch(error => {
      // Wait for explicit retry or reload. The draft keeps its original version.
      draftWrite = undefined;
      doc.update({ saving: false, saveFailed: true, error: error.message });
    }).finally(() => {
      writeRequest = undefined;
      flushRefresh();
    });
    return writeRequest;
  }
  async function saveDraft({ commit = false, retry = false } = {}) {
    if (writeRequest) return writeRequest;
    if (commit) {
      doc.commit();
      const pending = Array.from(grids).filter(grid => grid.hasPendingImages());
      if (pending.length) await Promise.all(pending.map(grid => grid.waitForImages()));
      if (writeRequest) return writeRequest;
      doc.commit();
    }
    const { book, changes, loading, saveFailed, savedPast } = doc.state;
    if (!changes.length || loading || !book || (saveFailed && !retry) || savePauses) return;
    const body = { version: book.version, changes };
    if (oversizedSave(body)) {
      doc.update({ saveFailed: true, error: 'Правки превышают 8 МБ. Уменьши их объём и сохрани таблицу.' });
      return;
    }
    const sent = new Map(changes.map(edit => [keyOf(edit), edit]));
    draftWrite = { editCount: 0 };
    return write(body, version => {
      // Only edits made during the request become pending against the new file.
      const { changes, past, future } = doc.state;
      const { editCount } = draftWrite;
      return {
        changes: unwrittenChanges(changes, sent),
        past: editCount ? past.slice(-editCount).map(batch => unwrittenChanges(batch, sent)) : [],
        future: future.map(batch => unwrittenChanges(batch, sent)),
        savedFuture: [], savedPast: version === book.version ? savedPast : pushHistory(savedPast, book.version),
      };
    });
  }
  const doc = {
    state: { ...clean, book: null, index: 0, initialized: false },
    subscribe(callback) { events.add(callback); return () => events.delete(callback); },
    snapshot: () => doc.state,
    registerGrid(grid) {
      grids.add(grid);
      return () => { grids.delete(grid); };
    },
    commit() {
      for (const grid of grids) grid.commit();
    },
    hasPendingImages() {
      return Array.from(grids).some(grid => grid.hasPendingImages());
    },
    pauseAutosave() {
      savePauses += 1;
      clearTimeout(saveTimer);
      return () => {
        savePauses -= 1;
        scheduleSave();
      };
    },
    flushDraft() { if (draftTimer !== undefined) writeDraft(); },
    update(next) {
      const prev = doc.state;
      const state = doc.state = { ...prev, ...next };
      if (state.changes !== prev.changes) {
        // Avoid re-serializing thousands of cells for every edit in a burst.
        // The first paste, undo to clean and successful saves persist immediately.
        if (state.changes.length > 100 && prev.changes.length) {
          if (draftTimer === undefined) draftTimer = setTimeout(writeDraft, 150);
        } else writeDraft();
        scheduleSave();
      }
      for (const listener of events) listener();
      if (isDirty(prev) !== isDirty(state) || prev.saving !== state.saving || prev.book !== state.book) changed();
    },
    refresh() {
      const { book, loading, saving } = doc.state;
      if (loading || saving) {
        pendingRefresh = true;
        return;
      }
      if (!book || isDirty(doc.state) || doc.hasPendingImages()) return;
      doc.commit();
      doc.load({ skipUnchanged: true });
    },
    async load({ discard = false, skipUnchanged = false } = {}) {
      const prev = doc.state;
      if (prev.loading || prev.saving || (isDirty(prev) && !discard)) return;
      doc.update({ initialized: true, loading: true, error: '' });
      try {
        const book = await api(path);
        if (skipUnchanged && prev.book?.version === book.version) {
          doc.update({ loading: false, error: prev.error });
          return;
        }
        const saved = prev.book ? prev.index : readViewState('cell', id)?.sheet;
        const index = Number.isInteger(saved) && saved >= 0 && saved < book.sheets.length ? saved : 0;
        let draft;
        if (!prev.book && !discard) {
          try { draft = JSON.parse(sessionStorage.getItem(key)); } catch { /* No draft. */ }
        }
        if (draft?.changes?.length && draft.version !== book.version) {
          // A recovered draft must never overwrite a newer copy on disk.
          book.version = draft.version;
          doc.update({ ...clean, book, index, changes: draft.changes, past: [[]], saveFailed: true,
            error: 'Файл изменился. Восстановлены правки поверх новой версии. Скопируй их и обнови таблицу.' });
        } else {
          const history = !discard && prev.book?.version === book.version
            ? { savedPast: prev.savedPast, savedFuture: prev.savedFuture, future: prev.future } : {};
          doc.update({ ...clean, ...history, book, index, changes: draft?.changes ?? [], past: draft?.changes?.length ? [[]] : [] });
        }
      } catch (error) {
        doc.update({ loading: false, error: error.message });
      } finally {
        flushRefresh();
      }
    },
    edit(edits) {
      const { book, changes, past, saving, loading, saveFailed, error } = doc.state;
      if (!book || (saving && !draftWrite) || loading || !edits.length) return false;
      const next = new Map();
      for (const edit of changes) next.set(keyOf(edit), edit);
      for (const edit of edits) {
        const key = keyOf(edit);
        const previous = next.get(key);
        if (changesCellContent(edit)) {
          // A value replaces any pending image, while formatting is independent.
          next.set(key, previous?.fill === undefined ? edit : { fill: previous.fill, ...edit });
        } else {
          next.set(key, { ...previous, ...edit });
        }
      }
      if (next.size > maxChanges) {
        doc.update({ error: 'Сохрани текущие правки. За раз можно внести до 5000 изменений.' });
        return false;
      }
      const updated = [...next.values()];
      if (edits.some(edit => edit.image) && oversizedSave({ version: book.version, changes: updated })) {
        doc.update({ error: 'Сохрани таблицу перед добавлением следующих изображений.' });
        return false;
      }
      if (draftWrite) draftWrite.editCount += 1;
      doc.update({ changes: updated, past: pushHistory(past, changes), future: [], savedFuture: [], error: saveFailed ? error : '' });
      return true;
    },
    history(redo) {
      if (doc.state.saving || doc.state.loading || doc.hasPendingImages()) return;
      doc.commit();
      const { book, changes, past, future, savedPast, savedFuture } = doc.state;
      if (!book) return;
      if (redo && future.length) {
        return doc.update({ changes: future.at(-1), future: future.slice(0, -1), past: pushHistory(past, changes) });
      }
      if (!redo && past.length) {
        return doc.update({ changes: past.at(-1), past: past.slice(0, -1), future: pushHistory(future, changes) });
      }
      if (changes.length) return;
      if (redo && savedFuture.length) {
        const target = savedFuture.at(-1);
        return write({ version: book.version, restoreVersion: target.version }, () => ({
          savedPast: pushHistory(savedPast, book.version), savedFuture: savedFuture.slice(0, -1), future: target.future,
        }));
      }
      if (!redo && savedPast.length) {
        return write({ version: book.version, restoreVersion: savedPast.at(-1) }, () => ({
          savedPast: savedPast.slice(0, -1), savedFuture: pushHistory(savedFuture, { version: book.version, future }), future: [],
        }));
      }
    },
    save: () => saveDraft({ commit: true, retry: true }),
    async flush() {
      do {
        if (writeRequest) await writeRequest;
        await saveDraft({ commit: true });
      } while (doc.state.changes.length && !doc.state.loading && !doc.state.saveFailed && !savePauses);
    },
  };
  return doc;
}

export function useSpreadsheet(id) {
  if (!documents.has(id)) documents.set(id, createDocument(id));
  const doc = documents.get(id);
  return [doc, useSyncExternalStore(doc.subscribe, doc.snapshot)];
}

// Reuse unsaved edits from the open tab for the canvas preview.
export function useSheetPreview(id) {
  useSpreadsheetStatus();
  const doc = documents.get(id);
  return useSyncExternalStore(doc?.subscribe ?? subscribe, doc?.snapshot ?? empty);
}
const empty = () => null;

if (typeof window !== 'undefined') {
  function flushDrafts() {
    for (const doc of documents.values()) doc.flushDraft();
  }
  window.addEventListener('pagehide', flushDrafts);
  document.addEventListener('visibilitychange', flushDrafts);
  window.addEventListener('beforeunload', event => {
    try { checkSheets(); } catch {
      event.preventDefault();
      event.returnValue = true;
    }
    flushDrafts();
  });
}
