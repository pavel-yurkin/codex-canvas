import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { tryFileSymlink } from './fs-fixtures.js'

test('XLSX create, save, restore, reopen, import and conflicts are scoped to a verified workspace file', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'orbiwise-spreadsheet-api-'))
  let server, base
  async function start() {
    server = spawn(process.execPath, [fileURLToPath(new URL('../server/index.js', import.meta.url))], {
      env: { ...process.env, PORT: '0', CANVAS_VAULT_DIR: join(temp, 'legacy'), CANVAS_WORKSPACES_DIR: join(temp, 'boards'),
        CODEX_HOME: temp, CANVAS_CODEX_BIN: join(temp, 'no-codex') },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const [line] = await once(createInterface({ input: server.stdout }), 'line', { signal: AbortSignal.timeout(6000) })
    base = line.match(/http:\/\/127\.0\.0\.1:\d+/u)[0]
  }
  async function stop() {
    if (server?.kill()) await once(server, 'exit')
  }
  t.after(async () => {
    await stop()
    await rm(temp, { recursive: true, force: true })
  })
  async function request(path, method = 'GET', body, expected = method === 'POST' ? 201 : 200) {
    const binary = Buffer.isBuffer(body)
    const response = await fetch(base + '/api/' + path, { method,
      headers: { 'Content-Type': binary ? 'application/octet-stream' : 'application/json' },
      body: binary ? body : JSON.stringify(body), signal: AbortSignal.timeout(8000) })
    const result = await response.json()
    assert.equal(response.status, expected, method + ' ' + path + ' ' + (result.message || ''))
    return result
  }

  await start()
  const { workspace } = await request('workspaces', 'POST', { title: 'Отчёты' })
  const scope = 'workspaces/' + workspace.id + '/'
  const books = scope + 'spreadsheets'
  const { root } = await request(scope + 'board')
  const original = await request(books, 'POST', { title: 'Продажи', x: 10, y: 20 })
  assert.equal(original.kind, 'file')
  assert.equal(original.path, 'Продажи.xlsx')
  const path = books + '/' + original.id
  const file = join(root, original.path)
  const blank = await request(path)
  const blankBytes = await readFile(file)
  assert.deepEqual(blank.sheets[0].cells, [])
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4yMAARAAIgAHj6JENKwAAAABJRU5ErkJggg=='
  const changes = [
    { sheet: 0, row: 0, col: 0, value: 'Сумма' },
    { sheet: 0, row: 1, col: 0, value: '17', fill: '#DDEEFF' },
    { sheet: 0, row: 2, col: 1, value: '', image },
    { sheet: 0, row: 8, col: 2, value: '=SUM(A2:A8)' },
  ]
  const updated = await request(path, 'PUT', { version: blank.version, changes })
  assert.notEqual(updated.version, blank.version)
  assert.deepEqual(updated.sheets[0].cells, [[0, 0, 'Сумма'], [1, 0, 17], [8, 2, '=SUM(A2:A8)', '=SUM(A2:A8)']])
  assert.deepEqual(updated.sheets[0].images, [[2, 1, image]])
  assert.deepEqual(updated.sheets[0].fills, [[1, 0, '#DDEEFF']])
  const bytes = await readFile(file)
  const sample = (await request(path + '?preview=1')).sheets[0]
  assert.deepEqual(sample.cells, updated.sheets[0].cells.slice(0, 2))
  assert.equal(sample.images, undefined)
  await request(path, 'PUT', { version: blank.version, changes }, 409)
  await request(path, 'PUT', { version: updated.version, changes: [{ ...changes[0], row: -1 }] }, 400)
  await request(path, 'PUT', { version: blank.version, restoreVersion: 'unknown' }, 409)
  await request(path, 'PUT', { version: updated.version, restoreVersion: 'unknown' }, 410)
  await request(path, 'PUT', { version: updated.version, restoreVersion: blank.version, changes }, 400)
  assert.deepEqual(await readFile(file), bytes)
  const restored = await request(path, 'PUT', { version: updated.version, restoreVersion: blank.version })
  assert.deepEqual(restored, blank)
  assert.deepEqual(await readFile(file), blankBytes)
  const redone = await request(path, 'PUT', { version: blank.version, restoreVersion: updated.version })
  assert.deepEqual(redone, updated)
  assert.deepEqual(await readFile(file), bytes)

  const parent = await request(scope + 'nodes', 'POST', { kind: 'frame', title: 'Архив' })
  const upload = books + '?name=' + encodeURIComponent('Копия.XLSX') + '&parentId=' + parent.id
  const copy = await request(upload, 'POST', bytes)
  assert.equal(copy.path, 'Архив/Копия.xlsx')
  await request(books + '/' + copy.id, 'PUT', { version: updated.version, restoreVersion: blank.version }, 410)
  assert.deepEqual(await readFile(join(root, copy.path)), bytes)
  const before = await readdir(root)
  await request(books + '?name=wrong.xlsx', 'POST', Buffer.from('not an Excel file'), 415)
  await request(books + '?name=wrong.txt', 'POST', bytes, 415)
  await request(books + '?name=broken.xlsx', 'POST', Buffer.from('PK xl/workbook.xml'), 422)

  // Old clients must not silently create an empty workbook for a remote URL.
  const url = 'https://docs.google.com/spreadsheets/d/example-file-123/edit'
  const shortcut = Buffer.from(JSON.stringify({ url }))
  await request(books + '?name=remote.gsheet', 'POST', shortcut, 415)
  await request(books, 'POST', { title: 'Remote', url }, 400)
  await request(books + '/google/status', 'GET', undefined, 404)
  await request(path + '/load', 'POST', {}, 404)
  await request(path + '/copy', 'POST', {}, 404)
  assert.deepEqual(await readdir(root), before)
  const other = await request('workspaces', 'POST', { title: 'Отдельная папка' })
  await request('workspaces/' + other.workspace.id + '/spreadsheets/' + original.id, 'GET', undefined, 404)
  await writeFile(join(root, 'notes.txt'), 'Keep')
  await writeFile(join(root, 'existing.gsheet'), shortcut)
  const board = await request(scope + 'board')
  for (const name of ['notes.txt', 'existing.gsheet']) {
    const node = board.nodes.find(item => item.path === name)
    assert.equal(node?.kind, 'file')
    await request(books + '/' + node.id, 'GET', undefined, 404)
    await request(books + '/' + node.id, 'PUT', { version: updated.version, changes }, 404)
  }
  assert.deepEqual(await readFile(join(root, 'existing.gsheet')), shortcut)

  await stop()
  await start()
  assert.deepEqual(await request(path), updated)
  assert.deepEqual(await request(books + '/' + copy.id), updated)
  await request(path, 'PUT', { version: updated.version, restoreVersion: blank.version }, 410)
  assert.deepEqual(await readFile(file), bytes)
  await rename(file, file + '.old')
  if (tryFileSymlink(t, join(root, copy.path), file)) {
    await request(path, 'GET', undefined, 409)
    await request(path, 'PUT', { version: updated.version, changes }, 409)
  }
  assert.deepEqual(await readFile(join(root, copy.path)), bytes)
  assert.equal(await readFile(join(root, 'notes.txt'), 'utf8'), 'Keep')
})
