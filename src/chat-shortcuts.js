import { quickChatPresets } from './chat-presets.js';

const storageKey = id => 'orbiwise-chat-shortcuts:' + id;

export function defaultChatShortcuts() {
  const slots = quickChatPresets.map(({ model, effort }) => ({ action: 'new', model, effort }));
  return [...slots, { action: 'empty' }];
}

// Only retain references and launch settings, never drafts or conversation text.
export function cleanShortcut(slot) {
  if (slot?.action === 'existing' && typeof slot.chatId === 'string' && slot.chatId) {
    return { action: 'existing', chatId: slot.chatId };
  }
  if (['pin', 'new'].includes(slot?.action) && typeof slot.model === 'string' && slot.model.trim()) {
    const clean = { action: slot.action, model: slot.model };
    if (typeof slot.effort === 'string' && slot.effort) clean.effort = slot.effort;
    return clean;
  }
  return { action: 'empty' };
}

// Earlier versions automatically pinned the first chat created by each
// preset. Only migrate recognizable default bindings, leaving chats on disk.
export function migrateChatShortcuts(slots, nodes) {
  const defaults = defaultChatShortcuts();
  return slots.map((slot, index) => {
    const preset = defaults[index];
    if (!preset.model) return slot;
    const matches = options => options?.model === preset.model && options.effort === preset.effort;
    if (slot.action === 'pin' && matches(slot)) return preset;
    if (slot.action !== 'existing') return slot;
    const chat = nodes.find(node => node.id === slot.chatId && node.kind === 'chat');
    if (!chat || chat.parentId || !matches(chat.runDefaults)) return slot;
    const title = shortcutTitle(preset);
    return chat.title === title || (chat.title.startsWith(title) && /^ \d+$/.test(chat.title.slice(title.length)))
      ? preset : slot;
  });
}

export function readChatShortcuts(id, nodes = []) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(id)));
    if (Array.isArray(saved) && saved.length === 4) return migrateChatShortcuts(saved.map(cleanShortcut), nodes);
    if (saved?.version === 2 && Array.isArray(saved.slots) && saved.slots.length === 4) return saved.slots.map(cleanShortcut);
  } catch { /* Use the initial bindings when storage is unavailable. */ }
  return defaultChatShortcuts();
}

export function saveChatShortcuts(id, slots) {
  localStorage.setItem(storageKey(id), JSON.stringify({ version: 2, slots: slots.map(cleanShortcut) }));
}

export function shortcutTitle({ model, effort }) {
  const name = model.replace(/^gpt-(\d+(?:\.\d+)?)-([a-z])/u, (_, version, letter) => version + ' ' + letter.toUpperCase());
  const level = effort === 'medium' ? 'Normal' : effort && effort[0].toUpperCase() + effort.slice(1);
  return level ? name + ' ' + level : name;
}

export function shortcutChat(slot, nodes) {
  const chat = slot.action === 'existing' && nodes.get(slot.chatId);
  return chat?.kind === 'chat' && !chat.archived ? chat : null;
}
