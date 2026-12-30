import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { stateFileName } from '../server/board.js'

test('removing cards affects only the selected canvas and a stale file deletion is rejected', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'orbis-removal-'))
  const vault = join(temp, 'vault')
  const project = join(vault, 'Project')
  await mkdir(project, { recursive: true })
  await writeFile(join(project, 'Note.md'), '# Note\n')
  await writeFile(join(project, 'data.csv'), 'x,y\n')
  const server = spawn(process.execPath, [fileURLToPath(new URL('../server/index.js', import.meta.url))], {
    env: { ...process.env, PORT: '0', CANVAS_VAULT_DIR: vault, CANVAS_WORKSPACES_DIR: join(temp, 'boards'),
      CODEX_HOME: temp, CANVAS_CODEX_BIN: join(temp, 'no-codex') },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(async () => {
    if (server.kill()) await once(server, 'exit')
    await rm(temp, { recursive: true, force: true })
  })
  const [line] = await once(createInterface({ input: server.stdout }), 'line', { signal: AbortSignal.timeout(6000) })
  const base = line.match(/http:\/\/127\.0\.0\.1:\d+/u)[0]
  async function request(path, method = 'GET', body, expected = 200) {
    const response = await fetch(base + '/api/' + path, { method, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000) })
    const data = await response.json()
    assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(data)}`)
    return data
  }

  // Both workspaces reference the same files on disk.
  const parent = await request('board')
  const { workspace } = await request('workspaces', 'POST', { path: project }, 201)
  const scope = `workspaces/${workspace.id}/`
  const initial = await request(scope + 'board')
  assert.equal(initial.nodes.length, 2)
  const ids = initial.nodes.map(node => node.id)
  const note = initial.nodes.find(node => node.path === 'Note.md')
  const file = initial.nodes.find(node => node.path === 'data.csv')
  const saved = await request(scope + 'edges', 'PUT', { edges: [{ id: 'link', source: note.id, target: file.id }] })
  assert.deepEqual(saved.changedMarkdown, [note.id])
  const linkedText = await readFile(join(project, 'Note.md'), 'utf8')
  assert.equal(linkedText, '# Note\n\n[data.csv](data.csv)\n')
  const hidden = await request(scope + 'nodes/visibility', 'PATCH', { ids, hidden: true })
  assert.deepEqual(hidden.nodes, initial.nodes.map(node => ({ ...node, hidden: true })))
  assert.deepEqual(hidden.edges, [])
  assert.deepEqual(await request(scope + 'board'), hidden)
  assert.deepEqual(JSON.parse(await readFile(join(project, stateFileName), 'utf8')).nodes, hidden.nodes)
  assert.deepEqual(await request(scope + 'canvas'), { nodes: [], edges: [] })
  assert.deepEqual(await request('board'), parent)

  const restored = await request(scope + 'nodes/visibility', 'PATCH', { ids, hidden: false })
  assert.deepEqual(restored, initial)
  await request(scope + `nodes/${note.id}/file`, 'DELETE', { path: 'old-name.md' }, 409)
  assert.deepEqual(await request(scope + 'board'), initial)
  assert.equal(await readFile(join(project, 'Note.md'), 'utf8'), linkedText)
  assert.equal(await readFile(join(project, 'data.csv'), 'utf8'), 'x,y\n')

  const chat = await request(scope + 'nodes', 'POST', { kind: 'chat', title: 'цпт' }, 201)
  const endpoint = scope + 'chat/' + chat.id
  await request(endpoint, 'DELETE', {}, 400)
  await request(endpoint, 'DELETE', { path: 'stale.md', artifactPath: null, threadId: null }, 409)
  assert.ok((await request(scope + 'board')).nodes.some(node => node.id === chat.id))
  assert.equal(chat.path, undefined)
  assert.ok(!(await readdir(project)).includes('цпт.md'))
})
