import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CANVAS_TAB_ID as canvas, initialWorkspace, openForkBeside, restoreWorkspace, updateWorkspace } from '../src/workspace-tabs.js'
import { siteAddress, webLink } from '../src/web-links.js'

const apply = (workspace, ...actions) => actions.reduce(updateWorkspace, workspace)
const open = (tabId, paneId) => ({ type: 'open', tabId, paneId })
const close = tabId => ({ type: 'close', tabId })
const pin = tabId => ({ type: 'pin', tabId })
const move = (tabId, paneId, index) => ({ type: 'move', tabId, paneId, index })
const split = { type: 'split' }
const reopen = { type: 'reopen' }

test('site fields infer HTTPS without relaxing canvas paste or accepting unsafe URLs', () => {
  assert.equal(siteAddress(' EXAMPLE.com/guide?q=1#start '), 'https://example.com/guide?q=1#start')
  assert.equal(siteAddress('пример.рф'), 'https://xn--e1afmkfd.xn--p1ai/')
  assert.equal(siteAddress('http://127.0.0.1:8080/'), 'http://127.0.0.1:8080/')
  const long = 'https://example.com/' + 'a'.repeat(2050)
  assert.equal(siteAddress(long), long)
  assert.equal(webLink(long), null)
  assert.equal(webLink('example.com'), null)
  for (const address of [null, 'one note', 'https://u:p@example.com', 'javascript:1', 'file:///local', 'data:text/html,test',
    'http://127.0.0.1:4322/api/board', 'http://localhost:5174', 'https://127.1:5174']) {
    assert.equal(siteAddress(address), null)
  }
})

test('sites stay independent of board nodes and expire along with closed tabs', () => {
  const id = 'web-' + crypto.randomUUID()
  const create = { type: 'open-site', tabId: id, value: { url: '' } }
  const change = { type: 'update-site', tabId: id, value: { url: 'https://example.test/guide', title: 'Guide' } }
  const start = apply(initialWorkspace, create, change, split, pin(id))
  assert.equal(start.panes[1].activeId, id)
  assert.deepEqual(start.sites[id], change.value)
  assert.deepEqual(restoreWorkspace(start, new Set()), start)
  assert.deepEqual(restoreWorkspace({ ...start, sites: { [id]: { url: 'javascript:1' } } }), initialWorkspace)
  assert.equal(apply(start, close(id)), start)
  const closed = apply(start, pin(id), close(id))
  assert.equal(apply(closed, change), closed)
  assert.deepEqual(apply(restoreWorkspace(closed, new Set()), reopen).sites, start.sites)
  let state = closed
  for (let i = 0; i < 20; i++) state = apply(state, open(String(i)), close(String(i)))
  assert.equal(state.sites, undefined)
})

test('tab drag uses the original drop slot in both directions and keeps the canvas open', () => {
  const start = apply(initialWorkspace, open('note'), open('chat'), open('other'))
  const forward = apply(start, move('note', 'left', 3))
  assert.deepEqual(forward.panes[0].tabs, [canvas, 'chat', 'note', 'other'])
  assert.equal(forward.panes[0].activeId, 'note')
  assert.equal(apply(forward, move('note', 'left', 3)), forward)
  const back = apply(forward, move('other', 'left', 1), move('chat', 'left'))
  assert.deepEqual(back.panes[0].tabs, [canvas, 'other', 'note', 'chat'])
  assert.equal(apply(back, close(canvas)), back)
  assert.equal(apply(back, move('missing', 'left', 1)), back)
  assert.deepEqual(start.panes[0].tabs, [canvas, 'note', 'chat', 'other'])
})

test('opening targets the pane beside the canvas, explicit picks move a tab without duplicating it', () => {
  let state = apply(initialWorkspace, split, open('chat'), { type: 'focus', paneId: 'left' }, open('note'))
  assert.deepEqual(state.panes[1].tabs, ['chat', 'note'])
  assert.equal(state.focusedPane, 'right')
  state = apply(state, open('chat', 'left'), open('chat'))
  assert.equal(state.focusedPane, 'left')
  assert.deepEqual(state.panes[0].tabs, [canvas, 'chat'])
  assert.deepEqual(state.panes[1].tabs, ['note'])
  state = apply(state, move('chat', 'right', 0))
  assert.equal(state.panes[0].activeId, canvas)
  assert.equal(state.panes[1].activeId, 'chat')
  assert.deepEqual(state.panes[1].tabs, ['chat', 'note'])
  state = apply(state, { type: 'select', tabId: 'note', paneId: 'right' }, { type: 'merge' })
  assert.equal(state.panes[0].activeId, 'note')
  assert.deepEqual(state.panes[0].tabs, [canvas, 'chat', 'note'])
})

test('forking a chat keeps the original tab visible and focuses the new chat on the right', () => {
  const start = apply(initialWorkspace, open('note'), open('chat'), pin('chat'), open('recent'), close('recent'))
  const state = apply(start, { type: 'fork', sourceId: 'chat', tabId: 'copy' })
  assert.deepEqual(state.panes, [
    { id: 'left', tabs: [canvas, 'note', 'chat'], activeId: 'chat' },
    { id: 'right', tabs: ['copy'], activeId: 'copy' },
  ])
  assert.equal(state.focusedPane, 'right')
  assert.deepEqual(state.pinned, ['chat'])
  assert.deepEqual(state.closed, start.closed)
  assert.deepEqual(restoreWorkspace(state), state)
  assert.equal(start.panes.length, 1)
  assert.deepEqual(apply(state, close('copy')).panes, start.panes)
})

test('forks reuse the opposite pane in either direction and preserve its tabs and size', () => {
  const start = apply(initialWorkspace, open('note'), open('chat'), split, open('note', 'left'),
    pin('note'), { type: 'ratio', value: 38 })
  const left = openForkBeside(start, 'chat', 'copy')
  assert.equal(left.focusedPane, 'left')
  assert.deepEqual(left.panes, [
    { id: 'left', tabs: [canvas, 'note', 'copy'], activeId: 'copy' },
    { id: 'right', tabs: ['chat'], activeId: 'chat' },
  ])
  const right = openForkBeside(left, 'copy', 'another')
  assert.deepEqual(right.panes.map(pane => pane.activeId), ['copy', 'another'])
  assert.deepEqual(right.panes[1].tabs, ['chat', 'another'])
  assert.equal(right.focusedPane, 'right')
  assert.deepEqual(right.pinned, ['note'])
  assert.equal(right.ratio, 38)
  assert.deepEqual(openForkBeside(right, 'copy', 'another'), right)
})

test('a late fork result does not reopen a closed source or duplicate it in another pane', () => {
  const pending = apply(initialWorkspace, open('chat'), close('chat'))
  assert.deepEqual(openForkBeside(pending, 'chat', 'copy'), apply(pending, open('copy')))
  const moved = apply(pending, reopen, split, move('chat', 'left'))
  const result = openForkBeside(moved, 'chat', 'copy')
  assert.deepEqual(result.panes.map(pane => pane.activeId), ['chat', 'copy'])
  assert.deepEqual(result.panes.map(pane => pane.tabs), [[canvas, 'chat'], ['copy']])
  assert.equal(openForkBeside(moved, 'chat', 'chat'), moved)
})

test('closing a pane restores a single canvas, reopening recovers side, position and width', () => {
  const start = apply(initialWorkspace, open('chat'), split, open('note'), { type: 'ratio', value: 38 })
  const closed = apply(start, close('chat'), close('note'))
  assert.deepEqual(closed.panes, initialWorkspace.panes)
  assert.equal(closed.focusedPane, 'left')
  assert.deepEqual(apply(closed, reopen), apply(start, close('chat')))
  const restored = apply(closed, reopen, reopen)
  assert.deepEqual(restored.panes[1].tabs, start.panes[1].tabs)
  assert.equal(restored.panes[1].activeId, 'chat')
  assert.equal(restored.ratio, 38)
  assert.equal(apply(restored, reopen), restored)

  const leftChat = apply(initialWorkspace, open('chat'), { type: 'split', tabId: canvas })
  assert.deepEqual(apply(leftChat, close('chat'), reopen), { ...leftChat, focusedPane: 'left' })
  const besideEmptyPane = apply(initialWorkspace, split, open('chat', 'left'))
  assert.deepEqual(apply(besideEmptyPane, close('chat')).panes, initialWorkspace.panes)
  assert.deepEqual(apply(besideEmptyPane, close('chat'), reopen), besideEmptyPane)
})

test('reopen history keeps 20 recent tabs, skipping tabs that were manually opened again', () => {
  let state = initialWorkspace
  for (let i = 0; i < 25; i++) state = apply(state, open(String(i)), close(String(i)))
  assert.equal(state.closed.length, 20)
  assert.equal(state.closed[0].tabId, '5')
  state = apply(state, open('24'), reopen)
  assert.equal(state.closed.length, 18)
  assert.equal(state.panes[0].activeId, '23')
  assert.deepEqual(state.panes[0].tabs, [canvas, '23', '24'])
})

test('pinning protects open tabs without reordering them and survives pane changes and restore', () => {
  const start = apply(initialWorkspace, open('note'), open('chat'))
  assert.equal(apply(start, pin(canvas), pin('missing')), start)
  const pinned = apply(start, pin('chat'), pin('note'))
  assert.deepEqual(pinned.pinned, ['chat', 'note'])
  assert.deepEqual(pinned.panes, start.panes)
  assert.equal(apply(pinned, close('chat'), close('note')), pinned)
  const moved = apply(pinned, split, move('note', 'right'), { type: 'merge' })
  assert.deepEqual(moved.panes[0].tabs, [canvas, 'chat', 'note'])
  assert.deepEqual(moved.pinned, pinned.pinned)
  const saved = { ...moved, pinned: ['chat', 'chat', canvas, 'missing', 'note'] }
  assert.deepEqual(restoreWorkspace(saved), moved)
  const pruned = apply(moved, { type: 'restore', validIds: new Set(['note']) })
  assert.deepEqual(pruned.pinned, ['note'])
  const unpinned = apply(pruned, pin('note'), close('note'))
  assert.deepEqual(unpinned.pinned, [])
  assert.deepEqual(unpinned.panes, initialWorkspace.panes)
  assert.deepEqual(unpinned.closed.map(item => item.tabId), ['note'])
})

test('restore normalizes saved panes, stale entries and duplicate IDs, including old snapshots', () => {
  const pending = { panes: [{ id: 'left', tabs: [null, 42, false, {}, '', 'chat'] }] }
  assert.deepEqual(restoreWorkspace(pending), apply(initialWorkspace, open('chat')))
  const validIds = new Set(['note', 'chat', 'another'])
  const saved = {
    focusedPane: 'right',
    ratio: 65,
    panes: [
      { id: 'left', tabs: [canvas, 'note', 'note'], activeId: 'note' },
      { id: 'right', tabs: [canvas, 'removed', 'note', 'chat'], activeId: 'removed' },
    ],
    closed: [null, { tabId: 'chat' }, { tabId: 'removed' }, { tabId: canvas }, { tabId: 'another' }],
  }
  const state = apply(initialWorkspace, { type: 'restore', saved, validIds })
  assert.deepEqual(state.panes[0].tabs, [canvas, 'note'])
  assert.deepEqual(state.panes[1], { id: 'right', tabs: ['chat'], activeId: 'chat' })
  assert.deepEqual(state.closed.map(item => item.tabId), ['another'])
  assert.equal(state.focusedPane, 'right')
  assert.equal(state.ratio, 65)
  assert.deepEqual(restoreWorkspace(state, validIds), state)
  const pruned = apply(state, { type: 'restore', validIds: new Set(['note']) })
  assert.deepEqual(pruned.panes, [{ id: 'left', tabs: [canvas, 'note'], activeId: 'note' }])
  assert.deepEqual(pruned.closed, [])
  assert.equal(pruned.focusedPane, 'left')
  assert.deepEqual(restoreWorkspace({ panes: [null], ratio: -2 }, validIds), initialWorkspace)
  assert.deepEqual(restoreWorkspace({ panes: [{ id: 'left', tabs: ['chat'] }] }, validIds),
    apply(initialWorkspace, open('chat')))
  const emptySplit = apply(initialWorkspace, split)
  assert.deepEqual(restoreWorkspace(emptySplit, validIds), emptySplit)
})
