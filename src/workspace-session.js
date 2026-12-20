const storeName = 'sessions';

async function workspaceSession(id, snapshot) {
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open('codex-canvas-workspaces', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      let restored;
      if (snapshot) {
        store.put(snapshot, id);
      } else {
        const request = store.get(id);
        request.onsuccess = () => {
          restored = request.result;
          if (restored) store.delete(id);
        };
      }
      transaction.oncomplete = () => resolve(restored);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export function restoreWorkspaceSession(id) {
  return workspaceSession(id);
}

export function saveWorkspaceSession(id, snapshot) {
  return workspaceSession(id, snapshot);
}
