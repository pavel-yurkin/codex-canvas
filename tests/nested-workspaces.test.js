import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

test('nested workspaces keep separate files and stable links across server restarts', { timeout: 20_000 }, async t => {
  const temporary = await mkdtemp(join(tmpdir(), 'canvas-nested-api-'))
  const storage = join(temporary, 'boards')
  let server
  let base
  async function start() {
    server = spawn(process.execPath, [fileURLToPath(new URL('../server/index.js', import.meta.url))], {
      env: { ...process.env, PORT: '0', CANVAS_VAULT_DIR: join(temporary, 'vault'), CANVAS_WORKSPACES_DIR: storage,
        CANVAS_CODEX_BIN: join(temporary, 'no-codex') },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let diagnostics = ''
    server.stderr.on('data', data => { diagnostics += data })
    base = await new Promise((resolve, reject) => {
      let output = ''
      server.stdout.on('data', data => {
        output += data
        const match = output.match(/http:\/\/127\.0\.0\.1:\d+/u)
        if (match) resolve(match[0])
      })
      server.once('error', reject)
      server.once('exit', code => reject(new Error(`Server exited (${code}): ${diagnostics}`)))
    })
  }
  async function stop() {
    if (server?.kill()) await once(server, 'exit')
  }
  t.after(async () => {
    await stop()
    await rm(temporary, { recursive: true, force: true })
  })

  async function request(path, method = 'GET', body, status = method === 'POST' ? 201 : 200) {
    const response = await fetch(base + '/api' + path, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(6000),
    })
    const data = await response.json()
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(data)}`)
    return data
  }

  async function createChild(scope, parentId, title) {
    const input = { title, x: 25, y: 80, width: 300, height: 110 }
    const { node, workspaces } = await request(scope + '/workspace-links', 'POST', input)
    const target = workspaces.find(item => item.id === node.targetWorkspaceId)
    assert.equal(target.parentWorkspaceId, parentId)
    assert.equal(dirname(target.root), await realpath(storage))
    assert.deepEqual(node, { ...input, kind: 'workspace', id: node.id, parentId: null, targetWorkspaceId: target.id })
    return { node, target, scope: '/workspaces/' + target.id }
  }

  await start()
  const child = await createChild('', 'default', 'Аналитика')
  const nested = await createChild(child.scope, child.target.id, 'Сегменты')
  assert.notEqual(child.target.root, nested.target.root)
  const note = await request(nested.scope + '/nodes', 'POST', { kind: 'sticky', text: 'Только на третьем уровне' })
  assert.deepEqual((await request('/board')).nodes, [child.node])
  assert.deepEqual((await request(child.scope + '/board')).nodes, [nested.node])
  assert.deepEqual((await request(nested.scope + '/board')).nodes, [note])
  const [exported] = (await request(child.scope + '/canvas')).nodes
  assert.equal(exported.type, 'link')
  assert.equal(exported.url, base + '/?workspace=' + nested.target.id)

  await request(child.scope + '/workspace-links', 'POST', { targetWorkspaceId: child.target.id }, 400)
  await request(child.scope + '/workspace-links', 'POST', { targetWorkspaceId: randomUUID() }, 404)
  await request('/nodes', 'POST', { kind: 'workspace', targetWorkspaceId: nested.target.id }, 400)
  const shortcut = await request('/workspace-links', 'POST', { targetWorkspaceId: nested.target.id, x: 30, y: 230 })
  assert.equal(shortcut.node.targetWorkspaceId, nested.target.id)
  assert.equal(shortcut.workspaces.length, 3)
  assert.deepEqual(shortcut.workspaces.find(item => item.id === nested.target.id), nested.target)
  await request(child.scope + '/workspace-links/' + shortcut.node.id, 'DELETE', {}, 404)
  assert.deepEqual((await request('/board')).nodes, [child.node, shortcut.node])
  const remaining = await request('/workspace-links/' + shortcut.node.id, 'DELETE', {})
  assert.deepEqual(remaining.nodes, [child.node])

  await stop()
  await start()
  const { workspaces } = await request('/workspaces')
  assert.deepEqual(workspaces.find(item => item.id === child.target.id), child.target)
  assert.deepEqual(workspaces.find(item => item.id === nested.target.id), nested.target)
  assert.deepEqual(await request('/board'), remaining)
  assert.deepEqual((await request(child.scope + '/board')).nodes, [nested.node])
  assert.deepEqual((await request(nested.scope + '/board')).nodes, [note])
})
