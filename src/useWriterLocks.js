import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { workspaceAPIPath, workspaceId } from './workspace-api.js';

const interval = 5000;
const cacheKey = 'orbiwise-writer-locks:' + workspaceId;
const linked = node => node.kind === 'chat' && !node.archived && node.threadId;

function remember(locked, checkedAt) {
  try {
    localStorage.setItem(cacheKey, JSON.stringify({ locked: [...locked], checkedAt }));
  } catch { /* The live check works even when browser storage is disabled. */ }
}

async function probe() {
  try {
    const response = await fetch(workspaceAPIPath('/project/writer-locks'), {
      cache: 'no-store', signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) return;
    const { locked } = await response.json();
    if (Array.isArray(locked)) return { locked, checkedAt: Date.now() };
  } catch { /* A missed status check must not prevent the workspace from opening. */ }
}

// Render the first frame with the current status, including restored chat tabs.
export async function initialWriterLocks(nodes) {
  if (!nodes.some(linked)) return;
  const current = await probe();
  if (current) return current;

  let previous;
  try { previous = JSON.parse(localStorage.getItem(cacheKey)); } catch { /* Private browsing. */ }
  // An older server may only have a one-time snapshot from the UI update.
  if (!previous) {
    try {
      const response = await fetch('/writer-locks/' + workspaceId + '.json', {
        cache: 'no-store', signal: AbortSignal.timeout(1000),
      });
      if (response.ok) previous = await response.json();
    } catch { /* No snapshot available. */ }
  }
  if (Array.isArray(previous?.locked) && Math.abs(Date.now() - previous.checkedAt) < 86400000) {
    const ids = new Set(nodes.filter(linked).map(node => node.id));
    return { ...previous, locked: previous.locked.filter(id => ids.has(id)), unverified: true };
  }
}

// Writer ownership can change without changes to the board or the transcript.
export default function useWriterLocks(nodes, initial) {
  const [writerLocked, setWriterLocked] = useState(() => new Set(initial?.locked));
  const [unverified, setUnverified] = useState(Boolean(initial?.unverified));
  const revision = useRef(0);
  const lastCheck = useRef(initial?.checkedAt ?? 0);
  const firstCheck = useRef(true);
  const threads = useMemo(() => nodes.filter(linked)
    .map(node => node.id + ':' + node.threadId).join(','), [nodes]);

  const markWriterLocked = useCallback(id => {
    // Drop any in-flight status response that predates a rejected send.
    revision.current++;
    lastCheck.current = Date.now();
    setWriterLocked(previous => new Set(previous).add(id));
  }, []);

  const dismissWarning = useCallback(id => {
    setWriterLocked(previous => {
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
  }, []);

  useEffect(() => {
    if (lastCheck.current) remember(writerLocked, lastCheck.current);
  }, [writerLocked]);

  useEffect(() => {
    if (!threads) {
      firstCheck.current = false;
      setWriterLocked(previous => previous.size ? new Set() : previous);
      return;
    }
    let timer;
    let disposed = false;
    async function refresh() {
      clearTimeout(timer);
      if (document.hidden || disposed) return;
      const request = ++revision.current;
      const status = await probe();
      if (disposed) return;
      if (request === revision.current) {
        setUnverified(!status);
        if (status) {
          const { locked, checkedAt } = status;
          lastCheck.current = checkedAt;
          setWriterLocked(previous => previous.size === locked.length && locked.every(id => previous.has(id))
            ? previous : new Set(locked));
        }
      }
      clearTimeout(timer);
      timer = setTimeout(refresh, status ? interval : 15000);
    }
    if (firstCheck.current) timer = setTimeout(refresh, interval);
    else refresh();
    firstCheck.current = false;
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [threads]);
  return { writerLocked, markWriterLocked, dismissWriterWarning: unverified ? dismissWarning : null };
}
