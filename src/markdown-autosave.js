export const autosaveDelay = 750;

const text = entry => entry.editorSession?.markdown ?? entry.draft;

export function hasChanges(entry) {
  return Boolean(entry?.ready && entry.saved !== text(entry));
}

// Keep timers and requests independent of mounted tabs. A save only advances the
// baseline and version, so typing (or undoing) during a write stays in the editor.
export function createMarkdownAutosave({ entries, patch, write, onSaved }) {
  const timers = new Map();
  const writes = new Map();

  function cancel(id) {
    clearTimeout(timers.get(id)?.timer);
    timers.delete(id);
  }

  function schedule(id) {
    const entry = entries().get(id);
    if (!hasChanges(entry) || entry.error || entry.loading || writes.has(id)) return cancel(id);
    const draft = text(entry);
    if (timers.get(id)?.draft === draft) return;
    cancel(id);
    timers.set(id, { draft, timer: setTimeout(() => save(id), autosaveDelay) });
  }

  function save(id) {
    cancel(id);
    if (writes.has(id)) return writes.get(id);
    const entry = entries().get(id);
    if (!hasChanges(entry) || entry.loading) return;
    patch(id, { saving: true, error: '' });
    const request = write(id, { markdown: text(entry), version: entry.version }).then(updated => {
      patch(id, { saved: updated.markdown, version: updated.version, path: updated.path, saving: false });
      onSaved?.(id, updated);
    }, problem => {
      // Wait for explicit retry or reload. Never retry a conflict with a newer version.
      patch(id, { saving: false, error: problem.message || 'Не удалось сохранить файл.' });
    }).finally(() => {
      writes.delete(id);
      schedule(id);
    });
    writes.set(id, request);
    return request;
  }

  async function settle(id) {
    while (true) {
      const entry = entries().get(id);
      if (writes.has(id)) await writes.get(id);
      else if (hasChanges(entry) && !entry.loading && !entry.error) await save(id);
      else return;
    }
  }

  // A workspace switch can carry failed drafts in its snapshot. A chat that
  // references those files must wait until their contents are really on disk.
  async function flush(ids) {
    const targets = [...(ids ?? entries().keys())];
    await Promise.all(targets.map(settle));
    if (!ids) return;
    for (const id of targets) {
      const entry = entries().get(id);
      if (hasChanges(entry)) throw new Error(`Не сохранён файл «${entry.path}». ${entry.error || 'Проверь изменения в редакторе.'}`);
    }
  }

  return {
    schedule, save, cancel, flush,
    isSaving: () => writes.size > 0,
    clear() { for (const id of timers.keys()) cancel(id); },
  };
}
