import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { drawingFile, hasDrawing, patchDrawing, readDrawing } from '../server/drawing.js'
import { addPoint, bounds, createDrawingWriter } from '../src/drawing.js'
import { tryFileSymlink } from './fs-fixtures.js'

const pen = { id: 'one', kind: 'pen', color: '#80dd39', width: 4, points: [21, 37, 84, -3, 83, 91], at: 1 }
const arrow = { ...pen, id: 'two', kind: 'arrow', points: [14, 14, 50, 29], at: 2 }

function fixture(t) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'orbiwise-drawing-')))
  t.after(() => rmSync(temp, { force: true, recursive: true }))
  return temp
}

test('brush sampling is zoom aware and Shift constrains lines, arrows and shapes', () => {
  const stroke = { ...pen, points: [20, 10] }
  addPoint(stroke, 21, 10, 0.1)
  assert.deepEqual(stroke.points, [20, 10])
  addPoint(stroke, 21, 10, 2)
  assert.deepEqual(stroke.points, [20, 10, 21, 10])
  assert.deepEqual(bounds(stroke), { left: 18, right: 23, top: 8, bottom: 12 })
  for (const kind of ['rectangle', 'ellipse', 'line', 'arrow']) {
    const shape = { ...stroke, kind, points: [20, 10, 20, 10] }
    addPoint(shape, 8, 12, 1, true)
    assert.deepEqual(shape.points, ['line', 'arrow'].includes(kind) ? [20, 10, 7.83, 10] : [20, 10, 8, 22])
    addPoint(shape, -1, 17, 1)
    assert.deepEqual(shape.points, [20, 10, -1, 17])
  }
})

test('drawing writer serializes concurrent gestures, sends only changes and retries an interrupted undo', async () => {
  const actions = []
  const first = Promise.withResolvers()
  const writer = createDrawingWriter(async patch => {
    actions.push(patch)
    if (actions.length === 1) return first.promise
    if (actions.length === 3) throw new Error('offline')
  })
  writer.set([pen])
  const request = writer.flush()
  writer.set([pen, arrow])
  assert.equal(writer.flush(), request)
  assert.equal(writer.dirty(), true)
  first.resolve()
  await request
  assert.deepEqual(actions, [{ add: [pen], remove: [] }, { add: [arrow], remove: [] }])
  assert.equal(writer.dirty(), false)
  writer.set([pen])
  await assert.rejects(writer.flush(), /offline/u)
  assert.equal(writer.dirty(), true)
  writer.set([pen, arrow])
  await writer.flush()
  assert.deepEqual(actions.slice(2), [{ add: [], remove: ['two'] }, { add: [arrow], remove: [] }])
  assert.equal(writer.dirty(), false)
})

test('saving merges tabs by ID and replaying or undoing a gesture preserves the stacking order', t => {
  const root = fixture(t)
  assert.deepEqual(readDrawing(root), [])
  assert.equal(hasDrawing(root), false)
  patchDrawing(root, { add: [pen], remove: [] })
  patchDrawing(root, { add: [arrow], remove: [] })
  patchDrawing(root, { add: [arrow], remove: [] })
  assert.equal(hasDrawing(root), true)
  assert.deepEqual(readDrawing(root), [pen, arrow])
  patchDrawing(root, { add: [], remove: ['one'] })
  assert.deepEqual(readDrawing(root), [arrow])
  patchDrawing(root, { add: [pen], remove: [] })
  assert.deepEqual(readDrawing(root), [pen, arrow])
  assert.throws(() => patchDrawing(root, { add: [{ ...pen, width: 5 }], remove: [] }), { status: 409 })
  assert.deepEqual(readDrawing(root), [pen, arrow])
})

test('malformed gestures, damaged files and symbolic links cannot overwrite a drawing', t => {
  const root = fixture(t)
  for (const invalid of [null, { kind: 'x' }, { width: -8 }, { points: [0] }, { points: [0, NaN] },
    { color: 'rgb(1 1 1)' }, { id: '' }, { points: [0, 0, 'a', 1] }, { kind: 'line', points: [2, 2] }]) {
    const stroke = invalid && { ...pen, ...invalid }
    assert.throws(() => patchDrawing(root, { add: [stroke], remove: [] }), { status: 400 })
  }
  assert.equal(hasDrawing(root), false)
  patchDrawing(root, { add: [pen], remove: [] })
  const file = join(root, drawingFile)
  writeFileSync(file, '{')
  assert.throws(() => patchDrawing(root, { add: [pen], remove: [] }), { status: 409 })
  assert.equal(readFileSync(file, 'utf8'), '{')
  rmSync(file)
  const target = join(root, 'keep')
  writeFileSync(target, 'untouched')
  if (tryFileSymlink(t, target, file)) {
    assert.throws(() => patchDrawing(root, { add: [pen], remove: [] }), { status: 409 })
  }
  assert.equal(readFileSync(target, 'utf8'), 'untouched')
})

test('drawing API keeps separate workspace files, outside board nodes and the exported canvas', async t => {
  const temp = fixture(t)
  const server = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: '0', CANVAS_VAULT_DIR: join(temp, 'legacy'), CANVAS_WORKSPACES_DIR: join(temp, 'boards'),
      CODEX_HOME: temp, CANVAS_CODEX_BIN: join(temp, 'unavailable') },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(async () => { if (server.kill()) await once(server, 'exit') })
  const [line] = await once(createInterface({ input: server.stdout }), 'line', { signal: AbortSignal.timeout(6000) })
  const base = line.match(/http:\/\/127\.0\.0\.1:\d+/u)[0]
  async function request(path, method = 'GET', body) {
    const res = await fetch(base + '/api/workspaces' + path, { method,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(4000) })
    assert.equal(res.ok, true, method + ' ' + path + ' gave ' + res.status)
    return res.json()
  }
  const first = (await request('', 'POST', { title: 'Доска 1' })).workspace
  const second = (await request('', 'POST', { title: 'Доска 2' })).workspace
  const route = '/' + first.id
  assert.equal((await request(route + '/board')).hasDrawing, undefined)
  assert.deepEqual(await request(route + '/drawing', 'PATCH', { add: [pen, arrow], remove: [] }), { count: 2 })
  assert.deepEqual(await request(route + '/drawing'), { strokes: [pen, arrow] })
  assert.deepEqual(await request('/' + second.id + '/drawing'), { strokes: [] })
  const current = await request(route + '/board')
  assert.equal(current.hasDrawing, true)
  assert.deepEqual(current.nodes, [])
  assert.deepEqual(await request(route + '/canvas'), { nodes: [], edges: [] })
})
