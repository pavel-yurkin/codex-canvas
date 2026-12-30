import { chatPresets } from './chat-presets.js';

const storageKey = id => 'orbiwise-chat-shortcuts:' + id;

export function defaultChatShortcuts() {
  const slots = ['astra-ultra', 'sol-ultra', 'sol-medium'].map(id => {
    const { model, effort } = chatPresets.find(item => item.id === id);
    return { action: 'pin', model, effort };
  });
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

export function readChatShortcuts(id) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(id)));
    if (Array.isArray(saved) && saved.length === 4) return saved.map(cleanShortcut);
  } catch { /* Use the initial bindings when storage is unavailable. */ }
  return defaultChatShortcuts();
}

export function saveChatShortcuts(id, slots) {
  localStorage.setItem(storageKey(id), JSON.stringify(slots.map(cleanShortcut)));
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
