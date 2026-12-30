import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readCanvasSession, saveCanvasSession } from '../src/canvas-session.js'
import { lastWorkspace, rememberWorkspace } from '../src/workspace-api.js'
import { readViewport, viewportSession } from '../src/viewport-session.js'

const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
let store
beforeEach(() => {
  store = new Map()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value),
    removeItem: key => store.delete(key),
  } })
})
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'localStorage', original)
  else delete globalThis.localStorage
})

test('the last successful folder is cleared on close and rejects damaged IDs', () => {
  rememberWorkspace('alpha-1')
  assert.equal(lastWorkspace(), 'alpha-1')
  rememberWorkspace('beta')
  assert.equal(lastWorkspace(), 'beta')
  rememberWorkspace(null)
  assert.equal(lastWorkspace(), null)
  localStorage.setItem('orbiwise-last-workspace', '../a')
  assert.equal(lastWorkspace(), null)
})

test('views only resume cards that still exist and never resume an unfinished creation', () => {
  const chat = { kind: 'chat', id: 'a' }
  const deck = { kind: 'file', id: 'deck', path: 'example.pptx' }
  const saved = { selectedIds: ['a', 'a', 'gone'], openedChatId: 'a', largeChatId: 'a',
    detailsOpen: true, navigatorOpen: false, toolId: 'sticky', minimap: true, presentationId: 'deck' }
  saveCanvasSession('one', saved)
  const clean = readCanvasSession('two', [chat, deck])
  assert.equal(clean.minimap, false)
  assert.deepEqual(readCanvasSession('one', [chat, deck]), { ...saved, selectedIds: ['a'], toolId: 'select' })
  assert.deepEqual(readCanvasSession('one', [{ ...chat, hidden: true }]), { ...clean, minimap: true })
  assert.equal(readCanvasSession('one', [{ ...chat, archived: true }]).openedChatId, null)
})

test('camera writes are batched and flush the last frame, even when move-end carries older data', () => {
  const first = { x: 10, y: 7, zoom: 1.1 }
  const final = { x: -210.42, y: 10.245, zoom: 0.427 }
  const camera = viewportSession('one')
  assert.equal(camera.defaultViewport, undefined)
  camera.onViewportChange(first)
  camera.onViewportChange(final)
  assert.equal(readViewport('one'), null)
  camera.onMoveEnd(null, first)
  assert.deepEqual(viewportSession('one').defaultViewport, final)
  assert.equal(readViewport('two'), null)
  for (const bad of ['{', 'null', '[]', '{"x":0,"y":0,"zoom":0}', '{"x":1e999,"y":0,"zoom":1}']) {
    localStorage.setItem('one', bad)
    assert.equal(readViewport('one'), null)
  }
})

test('blocked storage keeps the folder picker and canvas usable', () => {
  Object.defineProperty(globalThis, 'localStorage', { get() { throw new Error('denied') } })
  rememberWorkspace('one')
  assert.equal(lastWorkspace(), null)
  saveCanvasSession('one', { minimap: true })
  assert.equal(readCanvasSession('one', []).minimap, false)
  const camera = viewportSession('one')
  camera.onViewportChange({ x: 1, y: 2, zoom: 1 })
  camera.onMoveEnd()
  assert.equal(readViewport('one'), null)
})
