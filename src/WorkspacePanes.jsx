import { useEffect, useMemo } from 'react';
import WorkspaceView from './WorkspaceView.jsx';
import { CANVAS_TAB_ID } from './workspace-tabs.js';

// Listen before CodeMirror and the composer consume key events. Native macOS menu
// commands use the same DOM events and therefore the same unsaved-file checks.
export default function WorkspacePanes({ workspace, dispatch, title, items, editor, running, canvas,
  renderChat, onPick, disabled }) {
  const { focusedPane, panes, ratio, closed, pinned } = workspace;
  const { requestClose, renderDocument, isDirty, isSaving } = editor;
  const byId = useMemo(() => new Map(items.map(item => [item.id, item])), [items]);

  useEffect(() => {
    if (disabled) return;
    function handleKey(event) {
      if (event.defaultPrevented || event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey)
        || document.querySelector('dialog[open], [aria-modal="true"]')) return;
      const focused = panes.find(pane => pane.id === focusedPane);
      const { code, shiftKey } = event;
      const cycle = code === 'Tab' || (shiftKey && ['BracketLeft', 'BracketRight'].includes(code));
      const number = !shiftKey && /^Digit[1-9]$/.test(code);
      const reopen = shiftKey && code === 'KeyT';
      const close = !shiftKey && code === 'KeyW';
      if (!close && !cycle && !number && !reopen) return;
      event.preventDefault();
      event.stopPropagation();
      if (close) {
        if (!event.repeat && focused.activeId && focused.activeId !== CANVAS_TAB_ID && !pinned.includes(focused.activeId)) {
          requestClose(focused.activeId);
        }
      } else if (reopen) {
        if (!event.repeat) dispatch({ type: 'reopen' });
      } else {
        const ids = panes.flatMap(pane => pane.tabs);
        const step = code === 'BracketLeft' || (code === 'Tab' && shiftKey) ? -1 : 1;
        const index = number ? Number(code.at(-1)) - 1 : (ids.indexOf(focused.activeId) + step + ids.length) % ids.length;
        if (ids[index]) {
          // Both target panes may already be visible. Move keyboard focus with the selection.
          document.querySelectorAll('.workspace-tab-label')[index]?.focus({ preventScroll: true });
          dispatch({ type: 'select', tabId: ids[index] });
        }
      }
    }
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [panes, focusedPane, pinned, dispatch, requestClose, disabled]);

  function describe(id) {
    if (id === CANVAS_TAB_ID) return { id, title, kind: 'canvas' };
    const item = byId.get(id) ?? { id, title: editor.draftTitle(id) || 'Загрузка…', kind: 'markdown' };
    const state = item.kind === 'chat' ? { running: Boolean(running[id]) } : { dirty: isDirty(id), saving: isSaving(id) };
    return { ...item, ...state, pinned: pinned.includes(id) };
  }

  return (
    <WorkspaceView panes={panes.map(pane => ({ ...pane, tabs: pane.tabs.map(describe) }))}
      items={items} focusedPane={focusedPane} canvas={canvas} ratio={ratio}
      renderDocument={id => byId.get(id)?.kind === 'chat' ? renderChat(id) : renderDocument(id)}
      onPick={onPick} onFocusPane={paneId => dispatch({ type: 'focus', paneId })}
      onRatioChange={value => dispatch({ type: 'ratio', value })}
      onSelect={(paneId, tabId) => dispatch({ type: 'select', paneId, tabId })}
      onClose={requestClose} onCloseMany={requestClose}
      onPin={tabId => dispatch({ type: 'pin', tabId })}
      canReopen={closed.length > 0} onReopen={() => dispatch({ type: 'reopen' })}
      onSplit={tabId => dispatch({ type: 'split', tabId })}
      onMerge={() => dispatch({ type: 'merge' })}
      onMove={(tabId, paneId, index) => dispatch({ type: 'move', tabId, paneId, index })} />
  );
}
