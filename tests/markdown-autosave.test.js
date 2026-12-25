import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBoard } from '../server/board.js'
import { autosaveDelay, createMarkdownAutosave, hasChanges } from '../src/markdown-autosave.js'

function setup(t, persist) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const entries = new Map()
  const writes = []
  const patch = (id, change) => entries.set(id, { ...entries.get(id), ...change })
  const autosave = createMarkdownAutosave({
    entries: () => entries,
    patch,
    async write(id, body) {
      writes.push({ id, ...body })
      if (persist) return persist(id, body)
      return { path: id + '.md', markdown: body.markdown, version: body.version + 1 }
    },
  })
  function edit(id, markdown) {
    if (!entries.has(id)) patch(id, { ready: true, saved: '', version: 1 })
    patch(id, { editorSession: { markdown } })
    for (const key of entries.keys()) autosave.schedule(key)
  }
  t.after(() => autosave.clear())
  return { entries, writes, edit, autosave, tick: ms => t.mock.timers.tick(ms) }
}

test('each tab saves after its own idle period, coalescing edits and skipping cancelled drafts', async t => {
  const { entries, writes, edit, autosave, tick } = setup(t)
  edit('a', 'first')
  edit('b', 'other tab')
  tick(autosaveDelay - 1)
  edit('a', 'last')
  assert.equal(writes.length, 0)
  tick(1)
  assert.deepEqual(writes, [{ id: 'b', markdown: 'other tab', version: 1 }])
  tick(autosaveDelay - 1)
  assert.deepEqual(writes.at(-1), { id: 'a', markdown: 'last', version: 1 })
  await autosave.flush()
  assert.ok(!hasChanges(entries.get('a')))
  edit('a', 'more')
  edit('a', 'last')
  edit('b', 'gone')
  autosave.cancel('b')
  tick(autosaveDelay)
  assert.equal(writes.length, 2)
})

test('typing during a save preserves the new draft and uses the returned version for the next write', async t => {
  const { entries, writes, edit, autosave, tick } = setup(t)
  edit('a', 'in flight')
  const first = autosave.save('a')
  edit('a', 'latest')
  tick(autosaveDelay)
  assert.equal(autosave.isSaving(), true)
  assert.equal(writes.length, 1)
  await first
  assert.ok(hasChanges(entries.get('a')))
  tick(autosaveDelay)
  assert.deepEqual(writes[1], { id: 'a', markdown: 'latest', version: 2 })
  await autosave.flush()
  assert.equal(entries.get('a').saved, 'latest')
  assert.equal(autosave.isSaving(), false)
})

test('flushing linked context waits for a pending write and undo, ignoring unrelated notes', async t => {
  const { entries, writes, edit, autosave } = setup(t)
  edit('source', 'change')
  autosave.save('source')
  edit('source', '')
  edit('other', 'unsaved')
  await autosave.flush(new Set(['source', 'image']))
  assert.deepEqual(writes, [
    { id: 'source', markdown: 'change', version: 1 },
    { id: 'source', markdown: '', version: 2 },
  ])
  assert.ok(hasChanges(entries.get('other')))
  await autosave.flush()
  assert.equal(entries.get('other').saved, 'unsaved')
})

test('a concurrent file edit pauses autosave, keeps the local draft and blocks stale chat context', async t => {
  const root = mkdtempSync(join(tmpdir(), 'canvas-autosave-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const board = createBoard(root)
  const { id } = board.create({ kind: 'markdown', text: 'original' })
  const { path, markdown, version } = board.getMarkdown(id)
  const { entries, writes, edit, autosave, tick } = setup(t, (id, body) => board.saveMarkdown(id, body))
  entries.set(id, { ready: true, saved: markdown, version, path })
  edit(id, 'local')
  writeFileSync(join(root, path), 'external')
  tick(autosaveDelay)
  await autosave.flush()
  assert.match(entries.get(id).error, /Файл уже изменился/)
  assert.ok(hasChanges(entries.get(id)))
  edit(id, 'more')
  tick(autosaveDelay * 5)
  await assert.rejects(autosave.flush(new Set([id])), /Файл уже изменился/)
  assert.equal(writes.length, 1)
  assert.equal(entries.get(id).editorSession.markdown, 'more')
  assert.equal(board.getMarkdown(id).markdown, 'external')
  writeFileSync(join(root, path), markdown)
  await autosave.save(id)
  assert.equal(board.getMarkdown(id).markdown, 'more')
  assert.ok(!hasChanges(entries.get(id)))
})
