import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workspaceFromSearch, workspaceId, workspaceAPIPath, workspacePageURL } from '../src/workspace-api.js'

test('the start screen has no board API or implicit workspace', () => {
  for (const search of ['', '?workspace=', '?workspace=..%2Ffolder', '?view=canvas']) {
    assert.equal(workspaceFromSearch(search), null)
  }
  assert.equal(workspaceId, null)
  assert.equal(workspacePageURL(null), '/')
  assert.equal(workspacePageURL('../folder'), '/')
  assert.throws(() => workspaceAPIPath('/board'), /открой папку/u)
})

test('links round-trip explicit folder IDs including the previous default', () => {
  for (const id of ['default', 'f694bc71-5422-452d-9057-ea9afbf7336b']) {
    const url = new URL(workspacePageURL(id), 'http://localhost')
    assert.equal(workspaceFromSearch(url.search), id)
  }
})
