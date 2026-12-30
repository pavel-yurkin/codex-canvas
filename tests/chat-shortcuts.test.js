import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanShortcut, defaultChatShortcuts, readChatShortcuts, saveChatShortcuts, shortcutChat, shortcutTitle } from '../src/chat-shortcuts.js'

function useStorage(t, entries) {
  const storage = new Map(entries)
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
  } })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  return storage
}

test('Four quick chat buttons keep the requested models and reasoning levels', () => {
  const slots = defaultChatShortcuts()
  assert.equal(slots.length, 4)
  assert.deepEqual(slots.slice(0, 3).map(shortcutTitle), ['6.3 Astra Ultra', '6.2 Sol Ultra', '6.2 Sol Normal'])
  assert.deepEqual(slots[3], { action: 'empty' })
  assert.deepEqual(slots.map(slot => slot.action), ['new', 'new', 'new', 'empty'])
  slots[0].action = 'pin'
  assert.equal(defaultChatShortcuts()[0].action, 'new')
})

test('Old automatic pins become placement presets while custom and newly saved bindings stay intact', t => {
  const defaults = defaultChatShortcuts()
  const legacy = [
    { action: 'existing', chatId: 'auto' },
    { ...defaults[1], action: 'pin' },
    { action: 'existing', chatId: 'custom' },
    { action: 'pin', model: 'custom-model', effort: 'high' },
  ]
  const nodes = [
    { id: 'auto', kind: 'chat', title: '6.3 Astra Ultra 2', runDefaults: defaults[0] },
    { id: 'custom', kind: 'chat', title: 'Мой чат', runDefaults: defaults[2] },
  ]
  useStorage(t, [['orbiwise-chat-shortcuts:test', JSON.stringify(legacy)]])
  assert.deepEqual(readChatShortcuts('test', nodes), [...defaults.slice(0, 2), ...legacy.slice(2)])
  saveChatShortcuts('test', legacy)
  assert.deepEqual(readChatShortcuts('test', nodes), legacy)
  assert.deepEqual(readChatShortcuts('other', nodes), defaults)
})

test('Older nine-slot settings show the first four bindings and keep the remaining values on save', t => {
  const saved = defaultChatShortcuts()
  saved[3] = { action: 'existing', chatId: 'original' }
  const remaining = [
    { action: 'existing', chatId: 'older-chat' },
    { action: 'empty' },
    { action: 'empty' },
    { action: 'empty' },
    { action: 'new', model: 'custom-model', effort: 'high' },
  ]
  const key = 'orbiwise-chat-shortcuts:test'
  const storage = useStorage(t, [[key, JSON.stringify({ version: 2, slots: [...saved, ...remaining] })]])
  const compact = readChatShortcuts('test')
  assert.deepEqual(compact, saved)
  compact[3] = { action: 'empty' }
  saveChatShortcuts('test', compact)
  assert.deepEqual(readChatShortcuts('test'), compact)
  assert.deepEqual(JSON.parse(storage.get(key)), { version: 2, slots: [...compact, ...remaining] })
})

test('Saved bindings keep only a chat ID or model choices and ignore invalid actions', () => {
  assert.deepEqual(cleanShortcut({ action: 'existing', chatId: 'original', model: 'stale', title: 'secret' }),
    { action: 'existing', chatId: 'original' })
  assert.deepEqual(cleanShortcut({ action: 'new', model: 'sol', effort: '', chatId: 'stale', prompt: 'secret' }),
    { action: 'new', model: 'sol' })
  for (const slot of [null, {}, { action: 'existing', chatId: '' }, { action: 'new', model: 42 }, { action: 'delete' }]) {
    assert.deepEqual(cleanShortcut(slot), { action: 'empty' })
  }
})

test('Quick chat follows a renamed or hidden chat without substituting a copy if the original disappears', () => {
  const slot = { action: 'existing', chatId: 'original' }
  const original = { id: slot.chatId, title: 'Renamed', kind: 'chat', hidden: true }
  const nodes = new Map([[slot.chatId, original], ['copy', { ...original, id: 'copy' }]])
  assert.equal(shortcutChat(slot, nodes), original)
  original.archived = true
  assert.equal(shortcutChat(slot, nodes), null)
  nodes.delete(slot.chatId)
  assert.equal(shortcutChat(slot, nodes), null)
})
