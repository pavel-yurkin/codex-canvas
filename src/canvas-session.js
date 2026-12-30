import { isPresentation } from './presentations.js';

const keyFor = id => 'orbiwise-canvas-view:' + id;

export function readCanvasSession(id, nodes) {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(keyFor(id))); } catch { /* Start with a clean view. */ }
  const visible = new Map(nodes.filter(node => !node.hidden).map(node => [node.id, node]));
  const selectedIds = Array.isArray(saved?.selectedIds)
    ? [...new Set(saved.selectedIds.filter(item => visible.has(item)))] : [];
  const selected = selectedIds.length === 1 && visible.get(selectedIds[0]);
  const openedChatId = selected?.kind === 'chat' && !selected.archived && selected.id === saved.openedChatId
    ? selected.id : null;
  const deck = saved?.presentationId && nodes.find(node => node.id === saved.presentationId);
  return {
    selectedIds, openedChatId,
    largeChatId: openedChatId && openedChatId === saved.largeChatId ? openedChatId : null,
    presentationId: isPresentation(deck) ? deck.id : null,
    navigatorOpen: saved?.navigatorOpen === true,
    detailsOpen: Boolean(selected && saved?.detailsOpen === true),
    minimap: saved?.minimap === true,
    // Creation, deletion, and connector gestures must always be intentional.
    toolId: ['graph', 'hand', 'draw'].includes(saved?.toolId) ? saved.toolId : 'select',
  };
}

export function saveCanvasSession(id, view) {
  try { localStorage.setItem(keyFor(id), JSON.stringify(view)); } catch { /* Stay usable without storage. */ }
}
