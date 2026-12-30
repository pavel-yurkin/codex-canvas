import { workspaceId } from './workspace-api.js';

function key(kind, id) {
  return `orbiwise:view:${workspaceId}:${kind}:${id}`;
}

export function readViewState(kind, id) {
  try {
    return JSON.parse(localStorage.getItem(key(kind, id)));
  } catch {
    return null;
  }
}

export function saveViewState(kind, id, value) {
  try {
    if (value == null) localStorage.removeItem(key(kind, id));
    else localStorage.setItem(key(kind, id), JSON.stringify(value));
  } catch { /* In-memory tab positions still work when storage is disabled. */ }
}

// Avoid layout reads and synchronous storage writes during continuous scrolling.
// Keep a pending change on tab switches, immediate reloads and window close.
export function trackPosition(element, kind, id, snapshot) {
  let timer;
  function flush() {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    saveViewState(kind, id, snapshot());
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(flush, 150);
  }
  element.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', flush);
  return () => {
    element.removeEventListener('scroll', schedule);
    window.removeEventListener('pagehide', flush);
    document.removeEventListener('visibilitychange', flush);
    flush();
  };
}
