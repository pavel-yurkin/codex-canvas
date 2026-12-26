import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canHideCard, canTrashFile, isRemovalKey } from '../src/canvas-removal.js'
import { linkedSources } from '../src/chat-sources.js'

test('Delete and Backspace act on cards only outside editors, menus and dialogs', () => {
  for (const key of ['Delete', 'Backspace']) {
    const event = { key, target: { closest: () => null } }
    assert.equal(isRemovalKey(event), true)
    for (const field of ['defaultPrevented', 'repeat', 'isComposing', 'ctrlKey', 'metaKey', 'altKey', 'shiftKey']) {
      assert.equal(isRemovalKey({ ...event, [field]: true }), false)
    }
    for (const selector of ['input', 'textarea', '[contenteditable]', '[role="dialog"]', '[role="menu"]']) {
      const target = { closest: selectors => selectors.split(', ').includes(selector) }
      assert.equal(isRemovalKey({ ...event, target }), false)
    }
  }
  assert.equal(isRemovalKey({ key: 'Enter' }), false)
})

test('the file action excludes chats, folders, shortcut cards and virtual items', () => {
  const item = { id: 'real', path: 'report.md' }
  for (const kind of ['file', 'markdown', 'sticky', 'image']) {
    assert.equal(canTrashFile({ ...item, kind }), true)
  }
  assert.equal(canHideCard({ ...item, kind: 'chat' }), true)
  assert.equal(canTrashFile({ ...item, kind: 'chat', archived: true }), false)
  assert.equal(canTrashFile({ ...item, kind: 'markdown', vaultNote: true }), false)
  for (const kind of ['frame', 'folder', 'workspace']) {
    assert.equal(canHideCard({ ...item, kind }), false)
  }
})

test('hidden sources are excluded from linked frames, child counts and direct context', () => {
  const nodes = [
    { id: 'frame', kind: 'frame' },
    { id: 'secret', kind: 'markdown', parentId: 'frame', hidden: true },
    { id: 'other', kind: 'markdown', parentId: 'frame' },
    { id: 'chat', kind: 'chat' },
  ]
  const edges = ['frame', 'secret'].map(source => ({ source, target: 'chat' }))
  const result = linkedSources({ nodes, edges }, 'chat')
  assert.deepEqual(result.nodes.map(node => node.id), ['frame', 'other'])
  assert.deepEqual(result.children.get('frame'), ['other'])
  assert.equal(result.byId.has('secret'), false)
})
