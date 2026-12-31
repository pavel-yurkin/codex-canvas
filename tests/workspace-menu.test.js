import test from 'node:test'
import assert from 'node:assert/strict'
import { hiddenFoldersKey, readHiddenFolders, setFolderHidden, workspaceFolderTree, workspaceMenu } from '../src/workspace-menu.js'

function storage(t, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value })
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
    else delete globalThis.localStorage
  })
}

test('Hiding the active folder and its parent keeps navigation and children available', () => {
  const catalog = [
    { id: 'a', title: 'Board' },
    { id: 'b', title: 'Notes', parentWorkspaceId: 'a' },
    { id: 'c', title: 'Tasks', parentWorkspaceId: 'b' },
    { id: 'd', title: 'Notes' },
  ]
  const original = structuredClone(catalog)
  const menu = workspaceMenu(catalog, 'b', new Set(['a', 'b', 'missing']))
  assert.equal(menu.active.id, 'b')
  assert.equal(menu.parent.id, 'a')
  assert.deepEqual(menu.rows.map(row => [row.workspace.id, row.depth]), [['c', 0], ['d', 0]])
  assert.deepEqual(menu.hidden.map(item => item.id), ['a', 'b'])
  assert.deepEqual(catalog, original)
  const restored = workspaceMenu(catalog, 'b', new Set())
  assert.deepEqual(restored.rows.map(row => row.depth), [0, 1, 2, 0])
})

test('The legacy workspace is available only when active or needed for parent navigation', () => {
  const catalog = [{ id: 'default' }, { id: 'a', parentWorkspaceId: 'default' }, { id: 'b' }]
  const visible = id => workspaceMenu(catalog, id, new Set()).rows.map(row => row.workspace.id)
  assert.deepEqual(visible('b'), ['a', 'b'])
  assert.deepEqual(visible('a'), ['default', 'a', 'b'])
  assert.deepEqual(visible('default'), visible('a'))
  assert.equal(workspaceMenu(catalog, 'a', new Set(['default'])).parent.id, 'default')
})

test('The active main board comes first and physical folders fill gaps between saved boards', () => {
  const main = { id: 'balance', title: 'balance', root: 'C:\\work\\balance' }
  const unrelated = { id: 'other', title: 'Other', root: 'C:\\other' }
  const child = { id: 'mobs', title: 'mobs', root: 'C:\\work\\balance\\data\\mobs',
    parentWorkspaceId: main.id, pathFromParent: 'data/mobs' }
  const data = { title: 'data', root: 'C:\\work\\balance\\data', path: 'data' }
  const additional = { title: 'actors', root: 'C:\\work\\balance\\data\\actors', path: 'data/actors' }
  const discoveries = new Map([[main.root, [data]], [data.root, [child, additional]]])
  const { mainRow, rows, activeBranch } = workspaceFolderTree([unrelated, child, main], child.id, new Set(), discoveries)
  assert.equal(mainRow.workspace.id, main.id)
  assert.deepEqual(rows.map(({ workspace, depth }) => [workspace.title, depth]), [
    ['balance', 0], ['data', 1], ['mobs', 2], ['actors', 2], ['Other', 0],
  ])
  assert.deepEqual(activeBranch, new Set([child.root, data.root, main.root]))
  assert.equal(rows.find(row => row.workspace === additional).scope, main.id)
  const picker = workspaceFolderTree([unrelated, child, main])
  assert.equal(picker.rows[0].workspace.id, unrelated.id)
  assert.equal(picker.mainRow, undefined)
})

test('Only workspace IDs persist and restoring one folder keeps the others hidden', t => {
  const saved = new Map([[hiddenFoldersKey, '{'], ['drafts', 'unchanged']])
  storage(t, { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) })
  assert.equal(readHiddenFolders().size, 0)
  setFolderHidden('a', true)
  setFolderHidden('b', true)
  setFolderHidden('a', false)
  assert.deepEqual(readHiddenFolders(), new Set(['b']))
  assert.deepEqual([...saved], [[hiddenFoldersKey, '["b"]'], ['drafts', 'unchanged']])
})

test('Hiding and restoring still work in memory when local storage is unavailable', t => {
  storage(t, {
    getItem() { throw new Error('Storage disabled') },
    setItem() { throw new Error('Storage disabled') },
  })
  setFolderHidden('a', true)
  assert.deepEqual(readHiddenFolders(), new Set(['a']))
  setFolderHidden('a', false)
  assert.equal(readHiddenFolders().size, 0)
})
