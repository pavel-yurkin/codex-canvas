import { useEffect, useMemo } from 'react';
import WorkspaceView from './WorkspaceView.jsx';
import { CANVAS_TAB_ID } from './workspace-tabs.js';
import { checkSheets, releaseSheets, sheetDirty, sheetSaving, useSpreadsheetStatus } from './spreadsheet-store.js';
import { quickChatSlotCount } from './chat-shortcuts.js';
import { isWindows } from './platform.js';

// Listen before CodeMirror and the composer consume key events. Native macOS menu
// commands use the same DOM events and therefore the same unsaved-file checks.
export default function WorkspacePanes({ workspace, dispatch, title, items, editor, running, canvas,
  canvasSpreadsheetId, renderChat, renderPresentation, renderSpreadsheet, onSheetError, onPick, onChatShortcut,
  floatingNodeIds, onFloatingPin, onOpenSite, writerLocked, disabled }) {
  const { focusedPane, panes, ratio, closed, pinned } = workspace;
  const { renderDocument, isDirty, isSaving } = editor;
  const byId = useMemo(() => new Map(items.map(item => [item.id, item])), [items]);
  useSpreadsheetStatus();
  useEffect(() => {
    const openIds = new Set(panes.flatMap(pane => pane.tabs));
    if (canvasSpreadsheetId) openIds.add(canvasSpreadsheetId);
    releaseSheets(openIds);
  }, [panes, canvasSpreadsheetId]);
  function requestClose(ids) {
    try { checkSheets(Array.isArray(ids) ? ids : [ids]); }
    catch (error) { return onSheetError(error.message); }
    editor.requestClose(ids);
  }

  useEffect(() => {
    if (disabled) return;
    function handleKey(event) {
      if (event.defaultPrevented || event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey)
        || event.target.closest?.('.pinned-panel')
        || document.querySelector('dialog[open], [aria-modal="true"]')) return;
      const focused = panes.find(pane => pane.id === focusedPane);
      const { code, shiftKey } = event;
      // Some Windows input sources provide a virtual key without a physical key code.
      const virtualKey = isWindows && !code ? event.keyCode : 0;
      const virtualDigit = virtualKey >= 0x31 && virtualKey <= 0x39 ? virtualKey - 0x30 : 0;
      const digit = /^Digit[1-9]$/.test(code) ? Number(code.at(-1)) : virtualDigit;
      const primary = isWindows ? event.ctrlKey && !event.metaKey : event.metaKey && !event.ctrlKey;
      const quickChat = !shiftKey && digit > 0 && digit <= quickChatSlotCount;
      const chatSettings = (code === 'Comma' || virtualKey === 0xbc) && shiftKey === isWindows;
      if (primary && (quickChat || chatSettings)) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) onChatShortcut(chatSettings ? null : digit - 1);
        return;
      }
      const cycle = code === 'Tab' || (shiftKey && ['BracketLeft', 'BracketRight'].includes(code));
      const number = digit > 0 && (isWindows ? event.ctrlKey && !event.metaKey && shiftKey : !shiftKey);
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
        const index = number ? digit - 1 : (ids.indexOf(focused.activeId) + step + ids.length) % ids.length;
        if (ids[index]) {
          // Both target panes may already be visible. Move keyboard focus with the selection.
          document.querySelectorAll('.workspace-tab-label')[index]?.focus({ preventScroll: true });
          dispatch({ type: 'select', tabId: ids[index] });
        }
      }
    }
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [panes, focusedPane, pinned, dispatch, requestClose, onChatShortcut, disabled]);

  function describe(id) {
    if (id === CANVAS_TAB_ID) return { id, title, kind: 'canvas' };
    if (workspace.sites?.[id]) return { id, ...workspace.sites[id], kind: 'web', pinned: pinned.includes(id) };
    const item = byId.get(id) ?? { id, title: editor.draftTitle(id) || 'Загрузка…', kind: 'markdown' };
    const state = item.kind === 'chat' ? { running: Boolean(running[id]), writerLocked: !running[id] && writerLocked?.has(id) }
      : item.kind === 'spreadsheet' ? { dirty: sheetDirty(id), saving: sheetSaving(id) }
      : { dirty: isDirty(id), saving: isSaving(id) };
    return { ...item, ...state, pinned: pinned.includes(id) };
  }

  return (
    <WorkspaceView panes={panes.map(pane => ({ ...pane, tabs: pane.tabs.map(describe) }))}
      items={items} focusedPane={focusedPane} canvas={canvas} ratio={ratio}
      renderDocument={id => {
        const kind = byId.get(id)?.kind;
        if (kind === 'spreadsheet') return renderSpreadsheet(id);
        if (kind === 'presentation') return renderPresentation(id);
        return kind === 'chat' ? renderChat(id) : renderDocument(id);
      }}
      onPick={onPick} onFocusPane={paneId => dispatch({ type: 'focus', paneId })}
      onOpenSite={onOpenSite} onSiteChange={(tabId, value) => dispatch({ type: 'update-site', tabId, value })}
      onRatioChange={value => dispatch({ type: 'ratio', value })}
      onSelect={(paneId, tabId) => dispatch({ type: 'select', paneId, tabId })}
      onClose={requestClose} onCloseMany={requestClose}
      onPin={tabId => dispatch({ type: 'pin', tabId })}
      floatingNodeIds={floatingNodeIds} onFloatingPin={onFloatingPin}
      canReopen={closed.length > 0} onReopen={() => dispatch({ type: 'reopen' })}
      onSplit={tabId => dispatch({ type: 'split', tabId })}
      onMerge={() => dispatch({ type: 'merge' })}
      onMove={(tabId, paneId, index) => dispatch({ type: 'move', tabId, paneId, index })} />
  );
}
