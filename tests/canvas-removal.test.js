import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canDeleteCard, canHideCard, isRemovalKey, planCardRemoval, removalPaths, removalRequest } from '../src/canvas-removal.js'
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

test('deletion excludes folders, shortcut cards and virtual items', () => {
  const item = { id: 'real', path: 'report.md' }
  for (const kind of ['file', 'markdown', 'sticky', 'image']) {
    assert.equal(canDeleteCard({ ...item, kind }), true)
  }
  assert.equal(canHideCard({ ...item, kind: 'chat' }), true)
  assert.equal(canDeleteCard({ ...item, kind: 'chat', archived: true }), true)
  assert.equal(canDeleteCard({ ...item, kind: 'chat', historyOnly: true }), false)
  assert.equal(canDeleteCard({ ...item, kind: 'markdown', vaultNote: true }), false)
  for (const kind of ['frame', 'folder', 'workspace']) {
    assert.equal(canHideCard({ ...item, kind }), false)
  }
})

test('default removal trashes backing files while hiding is always explicit for files', () => {
  const files = ['report.md', 'slides.pptx', 'figure.png', 'todo.md'].map((path, i) => ({
    id: 'card-' + i, path, kind: ['markdown', 'file', 'image', 'sticky'][i],
  }))
  for (const file of files) {
    assert.deepEqual(planCardRemoval([file]), { items: [file], deleting: true, label: 'Удалить файл' })
    assert.equal(planCardRemoval([{ ...file, hidden: true }]).deleting, true)
    assert.deepEqual(removalRequest(file), { url: '/nodes/' + file.id + '/file', body: { path: file.path } })
  }
  assert.deepEqual(planCardRemoval(files), { items: files, deleting: true, label: 'Удалить файлы' })
  assert.deepEqual(planCardRemoval(files, 'hide'), { items: files, deleting: false, label: 'Скрыть с канваса' })
})

test('local, hidden, archived and deferred chat cards offer deletion separately from hiding', () => {
  const live = { id: 'live', kind: 'chat', path: 'live.md' }
  const archived = { id: 'archive', kind: 'chat', archived: true, artifactPath: 'summary.md', path: 'chat_archive/archive.md', threadId: 'original' }
  const deferred = { id: 'imported', kind: 'chat', deferredHistory: true, threadId: 'other' }
  const file = { id: 'image', kind: 'image', path: 'photo.jpg' }
  for (const chat of [live, { ...live, hidden: true }, archived, deferred]) {
    assert.deepEqual(planCardRemoval([chat]), { items: [chat], deleting: true, label: 'Удалить чат' })
    assert.deepEqual(planCardRemoval([chat], 'hide'), { items: [chat], deleting: false, label: 'Скрыть с канваса' })
  }
  assert.equal(planCardRemoval([live, archived]).label, 'Удалить чаты')
  const items = [live, file, archived, deferred]
  assert.deepEqual(planCardRemoval(items), { items, deleting: true, label: 'Удалить выбранные карточки' })
  assert.deepEqual(items.flatMap(removalPaths), ['live.md', 'photo.jpg', 'chat_archive/archive.md', 'summary.md'])
  assert.deepEqual(removalRequest(live), {
    url: '/chat/live', body: { path: 'live.md', artifactPath: null, threadId: null },
  })
  assert.deepEqual(removalRequest(archived), {
    url: '/chat/archive', body: { path: 'chat_archive/archive.md', artifactPath: 'summary.md', threadId: 'original' },
  })
  assert.deepEqual(removalRequest(deferred), {
    url: '/chat/imported', body: { path: null, artifactPath: null, threadId: 'other' },
  })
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
