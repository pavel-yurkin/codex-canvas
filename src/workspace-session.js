import { useLayoutEffect } from 'react';

const storeName = 'sessions';
const fields = ['chatDrafts', 'chatFiles', 'runOptions', 'chatQueues'];
const writers = new Map();
let connection;

function openDatabase() {
  // Reuse the connection while typing. A suspended WebView can close it.
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('codex-canvas-workspaces', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => {
      const database = request.result;
      database.onclose = database.onversionchange = () => {
        database.close();
        connection = undefined;
      };
      resolve(database);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => {
    connection = undefined;
    throw error;
  });
  return connection;
}

async function transaction(action) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(storeName, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    try {
      action(tx.objectStore(storeName));
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

// Keep each field of each chat separate. A keystroke must not clone attached
// images or overwrite unrelated edits from another window.
export function chatChanges(previous, current) {
  const changes = [];
  for (const field of fields) {
    const before = previous?.[field] ?? {};
    const after = current[field] ?? {};
    if (before === after) continue;
    for (const chatId of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (before[chatId] === after[chatId]) continue;
      const value = after[chatId];
      changes.push({ field, chatId, value: (field === 'chatFiles' || field === 'chatQueues') && !value?.length ? undefined : value });
    }
  }
  return changes;
}

// WebKit can reject File objects in IndexedDB. Read bytes only when the
// attachment list changes, before opening the transaction.
async function serializeFiles(files) {
  return Promise.all(files.map(async file => ({
    name: file.name, type: file.type, lastModified: file.lastModified, bytes: await file.arrayBuffer(),
  })));
}

function restoreFiles(files) {
  return files.map(file => file instanceof File ? file : new File([file.bytes], file.name, file));
}

async function serializeAttachments(changes) {
  for (const entry of changes) {
    if (!entry.value) continue;
    if (entry.field === 'chatFiles') entry.value = await serializeFiles(entry.value);
    if (entry.field === 'chatQueues') {
      entry.value = await Promise.all(entry.value.map(async item => ({ ...item, files: await serializeFiles(item.files) })));
    }
  }
}

function applyChanges(store, id, changes) {
  for (const entry of changes) {
    const key = [id, entry.field, entry.chatId];
    if (entry.value === undefined) {
      store.delete(key);
      // Remember even an empty session so stale sessionStorage can't revive a sent draft.
      store.put({}, [id]);
    } else {
      store.put(entry, key);
    }
  }
}

export async function restoreWorkspaceSession(id) {
  let restored;
  await transaction(store => {
    // A folder switch saves a one-time layout under the original string key.
    // Array keys occupy a separate range in the same version-1 object store.
    const snapshot = store.get(id);
    const chats = store.getAll(IDBKeyRange.bound([id], [id, []]));
    chats.onsuccess = () => {
      restored = snapshot.result;
      if (restored) store.delete(id);
      if (chats.result.length) {
        restored = { ...restored, ...Object.fromEntries(fields.map(field => [field, {}])) };
        for (const { field, chatId, value } of chats.result) {
          if (!fields.includes(field)) continue;
          if (field === 'chatFiles') restored[field][chatId] = restoreFiles(value);
          else if (field === 'chatQueues') restored[field][chatId] = value.map(item => ({ ...item, files: restoreFiles(item.files) }));
          else restored[field][chatId] = value;
        }
      } else if (restored) {
        // Migrate a folder last closed by an older version without losing images.
        applyChanges(store, id, chatChanges(null, restored));
      }
    };
  });
  writers.set(id, { previous: restored, pending: Promise.resolve() });
  return restored;
}

function persist(id, current, switching) {
  let writer = writers.get(id);
  if (!writer) {
    writer = { pending: Promise.resolve() };
    writers.set(id, writer);
  }
  writer.latest = current;
  const write = writer.pending.then(async () => {
    // Drop intermediate keystrokes queued behind a large image write.
    if (!switching && current !== writer.latest) return;
    const changes = chatChanges(writer.previous, current);
    if (!switching && !changes.length) return;
    await serializeAttachments(changes);
    await transaction(store => {
      applyChanges(store, id, changes);
      if (switching) store.put({ tabs: current.tabs, markdown: current.markdown }, id);
    });
    writer.previous = current;
  });
  // Keep the last successful baseline so a failed write is retried on the
  // next edit or folder switch. A switch must still surface the failure.
  writer.pending = write.catch(() => {});
  return write;
}

export function useChatSession(id, { chatDrafts, chatFiles, runOptions, chatQueues }) {
  useLayoutEffect(() => {
    persist(id, { chatDrafts, chatFiles, runOptions, chatQueues }, false);
  }, [id, chatDrafts, chatFiles, runOptions, chatQueues]);
}

export function saveWorkspaceSession(id, snapshot) {
  return persist(id, snapshot, true);
}
