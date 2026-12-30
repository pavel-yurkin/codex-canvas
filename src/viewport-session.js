import { useLayoutEffect, useMemo } from 'react';

function validViewport(view) {
  return Number.isFinite(view?.x) && Number.isFinite(view.y)
    && Number.isFinite(view.zoom) && view.zoom >= 0.05 && view.zoom <= 2.25;
}

export function readViewport(key) {
  try {
    const view = JSON.parse(localStorage.getItem(key));
    if (validViewport(view)) return { x: view.x, y: view.y, zoom: view.zoom };
  } catch { /* No saved camera in this profile. */ }
  return null;
}

// Keep the latest transform outside of React. A wheel gesture can finish after
// the window goes away, so also flush the last frame on hide and on unmount.
export function viewportSession(key) {
  let pending;
  let timer;
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!pending) return;
    try { localStorage.setItem(key, JSON.stringify(pending)); } catch { /* Storage is optional. */ }
    pending = undefined;
  }
  return {
    defaultViewport: readViewport(key) ?? undefined,
    onViewportChange(view) {
      if (!validViewport(view)) return;
      pending = view;
      timer ??= setTimeout(flush, 150);
    },
    onMoveEnd: flush,
  };
}

export function useViewportSession(key) {
  const view = useMemo(() => viewportSession(key), [key]);
  useLayoutEffect(() => {
    const flush = view.onMoveEnd;
    const hide = () => { if (document.hidden) flush(); };
    window.addEventListener('pagehide', flush);
    window.addEventListener('blur', flush);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('blur', flush);
      document.removeEventListener('visibilitychange', hide);
      flush();
    };
  }, [view]);
  return view;
}
