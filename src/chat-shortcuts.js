import { quickChatPresets } from './chat-presets.js';

export const quickChatSlotCount = 4;
const previousWindowsSlotCount = 9;
const storageKey = id => 'orbiwise-chat-shortcuts:' + id;

export function defaultChatShortcuts() {
  return Array.from({ length: quickChatSlotCount }, (_, index) => {
    const preset = quickChatPresets[index];
    return preset ? { action: 'new', model: preset.model, effort: preset.effort } : { action: 'empty' };
  });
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
    if (!preset?.model) return slot;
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

function storedChatShortcuts(id) {
  try {
    return JSON.parse(localStorage.getItem(storageKey(id)));
  } catch {
    return null;
  }
}

function versionTwoSlots(saved) {
  return saved?.version === 2 && Array.isArray(saved.slots)
    && [quickChatSlotCount, previousWindowsSlotCount].includes(saved.slots.length) ? saved.slots : [];
}

export function readChatShortcuts(id, nodes = []) {
  const saved = storedChatShortcuts(id);
  if (Array.isArray(saved) && saved.length === quickChatSlotCount) {
    return migrateChatShortcuts(saved.map(cleanShortcut), nodes);
  }
  const slots = versionTwoSlots(saved).slice(0, quickChatSlotCount);
  return slots.length ? slots.map(cleanShortcut) : defaultChatShortcuts();
}

export function saveChatShortcuts(id, slots) {
  // Keep bindings saved by the earlier nine-slot Windows layout.
  const remaining = slots.length === quickChatSlotCount
    ? versionTwoSlots(storedChatShortcuts(id)).slice(quickChatSlotCount) : [];
  localStorage.setItem(storageKey(id), JSON.stringify({ version: 2, slots: [...slots, ...remaining].map(cleanShortcut) }));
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
