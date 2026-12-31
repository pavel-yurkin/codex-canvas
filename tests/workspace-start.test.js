import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { stateFileName } from '../server/board.js'
import { createWorkspaceRegistry } from '../server/workspaces.js'

async function fixture(t) {
  const temp = await mkdtemp(join(tmpdir(), 'orbiwise-start-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  return { temp, vault: join(temp, 'vault'), storage: join(temp, 'boards') }
}

async function start(t, { temp, vault, storage }) {
  const server = spawn(process.execPath, [fileURLToPath(new URL('../server/index.js', import.meta.url))], {
    env: { ...process.env, PORT: '0', CANVAS_VAULT_DIR: vault, CANVAS_WORKSPACES_DIR: storage,
      CODEX_HOME: temp, CANVAS_CODEX_BIN: join(temp, 'no-codex') },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(async () => {
    if (server.kill()) await once(server, 'exit')
  })
  const [line] = await once(createInterface({ input: server.stdout }), 'line', { signal: AbortSignal.timeout(6000) })
  const base = line.match(/http:\/\/127\.0\.0\.1:\d+/u)[0]
  async function request(path, body, status = body ? 201 : 200) {
    const response = await fetch(base + '/api/' + path, { method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) })
    assert.equal(response.status, status)
    return response.json()
  }

  return request
}

test('scoped health checks verify the directory without creating its board', async t => {
  const paths = await fixture(t)
  const id = 'a5995642-145e-4369-b046-6f7a195a0d52'
  const folder = join(paths.storage, 'New')
  const marker = '.codex-canvas-workspace.json'
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, marker), JSON.stringify({ id, version: 1 }))
  const request = await start(t, paths)
  await request('workspaces/default/health', undefined, 404)
  await request('workspaces/missing/health', undefined, 404)
  assert.deepEqual(await request(`workspaces/${id}/health`), { app: 'orbiwise', root: await realpath(folder) })
  assert.deepEqual(await request(`workspaces/${id}/nodes/missing`, undefined, 404), { message: 'Карточка не найдена.' })
  assert.deepEqual(await readdir(folder), [marker])
  assert.deepEqual((await request(`workspaces/${id}/board`)).nodes, [])
  assert.deepEqual((await readdir(folder)).sort(), [marker, stateFileName])
})

test('health and folder selection do not initialize the legacy board', async t => {
  const { temp, vault, storage } = await fixture(t)
  const request = await start(t, { temp, vault, storage })
  const root = join(await realpath(temp), 'vault')
  assert.deepEqual(await request('health'), { app: 'orbiwise', root })
  assert.deepEqual(await request('workspaces'), { workspaces: [] })
  await request('not-an-api', undefined, 404)
  await request('workspaces/missing/board', undefined, 404)
  assert.deepEqual(await readdir(temp), [])

  const project = join(temp, 'Project')
  await mkdir(project)
  await writeFile(join(project, 'Note.md'), '# Title')
  const { workspace } = await request('workspaces', { path: project })
  const { nodes } = await request('workspaces/' + workspace.id + '/board')
  assert.deepEqual(nodes.map(node => node.path), ['Note.md'])
  assert.deepEqual((await request('workspaces')).workspaces, [workspace])
  assert.deepEqual((await readdir(temp)).sort(), ['Project', 'boards'])
  assert.deepEqual(await request('board'), { root, nodes: [], edges: [] })
  assert.deepEqual(await readdir(vault), [stateFileName])
})

test('reading a canvas node uses its own board and does not initialize or sync layouts', async t => {
  const paths = await fixture(t)
  const request = await start(t, paths)
  await request('nodes/missing', undefined, 404)
  assert.deepEqual(await readdir(paths.temp), [])

  const legacyNode = await request('nodes', { kind: 'chat', title: 'Legacy chat' })
  assert.deepEqual(await request(`nodes/${legacyNode.id}`), legacyNode)

  const project = join(paths.temp, 'Project')
  await mkdir(project)
  const { workspace } = await request('workspaces', { path: project })
  const nodesPath = `workspaces/${workspace.id}/nodes`
  const projectNode = await request(nodesPath, { kind: 'chat', title: 'Project chat' })
  const layout = join(project, stateFileName)
  const saved = await readFile(layout, 'utf8')
  await writeFile(join(project, 'New file.md'), '# External file\n')

  assert.deepEqual(await request(`${nodesPath}/${projectNode.id}`), projectNode)
  assert.deepEqual(await request(`${nodesPath}/${legacyNode.id}`, undefined, 404), { message: 'Карточка не найдена.' })
  await request(`nodes/${projectNode.id}`, undefined, 404)
  assert.equal(await readFile(layout, 'utf8'), saved)
})

test('only an explicitly opened folder gets a layout, preserving legacy links and IDs', async t => {
  const { vault, storage } = await fixture(t)
  await mkdir(vault)
  const registry = createWorkspaceRegistry(vault, storage)
  assert.deepEqual(registry.list(), [])
  const other = registry.create('Работа')
  assert.throws(() => registry.addWorkspaceLink(other.id, { targetWorkspaceId: 'default' }), { status: 404 })
  assert.deepEqual(await readdir(vault), [])

  const initial = registry.attach(vault)
  assert.equal(initial.id, 'default')
  const link = registry.addWorkspaceLink(initial.id, { targetWorkspaceId: other.id })
  const restarted = createWorkspaceRegistry(vault, storage)
  assert.deepEqual(restarted.attach(vault), initial)
  assert.deepEqual(restarted.open('default').board.get().nodes, [link])
})

test('a damaged legacy layout stays untouched and does not block unrelated folders', async t => {
  const { vault, storage } = await fixture(t)
  await mkdir(vault)
  const file = join(vault, stateFileName)
  await writeFile(file, '{')
  const registry = createWorkspaceRegistry(vault, storage)
  assert.deepEqual(registry.list().map(item => item.id), ['default'])
  const project = registry.create('Новая папка')
  assert.deepEqual(registry.open(project.id).board.get().nodes, [])
  assert.throws(() => registry.open('default'), /повреждён/u)
  assert.equal(await readFile(file, 'utf8'), '{')
})

test('a replaced parent cannot redirect the deferred creation of the legacy folder', async t => {
  const { temp, vault, storage } = await fixture(t)
  const registry = createWorkspaceRegistry(join(vault, 'Nested'), storage)
  const other = join(temp, 'Other')
  await mkdir(other)
  await symlink(other, vault, 'junction')
  assert.throws(() => registry.open('default'), { status: 409 })
  assert.deepEqual(await readdir(other), [])
})
