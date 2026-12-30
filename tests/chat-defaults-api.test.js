import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createBoard } from '../server/board.js'

test('Chat shortcuts persist the model and optional effort on creation and fork', async t => {
  const tmp = await mkdtemp(join(tmpdir(), 'orbiwise-chat-defaults-'))
  const server = spawn(process.execPath, [fileURLToPath(new URL('../server/index.js', import.meta.url))], {
    env: { ...process.env, PORT: '0', CANVAS_VAULT_DIR: join(tmp, 'vault'), CANVAS_WORKSPACES_DIR: join(tmp, 'boards'),
      CODEX_HOME: tmp, CANVAS_CODEX_BIN: join(tmp, 'no-codex') },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(async () => {
    if (server.kill()) await once(server, 'exit')
    await rm(tmp, { recursive: true, force: true })
  })
  const [line] = await once(createInterface({ input: server.stdout }), 'line', { signal: AbortSignal.timeout(6000) })
  const base = line.match(/http:\/\/127\.0\.0\.1:\d+/u)[0]
  async function request(path, body, status = body ? 201 : 200) {
    const response = await fetch(base + '/api/' + path, { method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) })
    const data = await response.json()
    assert.equal(response.status, status, path + ' ' + JSON.stringify(data))
    return data
  }
  const { workspace } = await request('workspaces', { title: 'Shortcuts' })
  const scope = 'workspaces/' + workspace.id + '/'
  const create = (input, status) => request(scope + 'nodes', { kind: 'chat', ...input }, status)
  const { root } = await request(scope + 'board')
  const before = await readdir(root)
  const model = 'gpt-6.2-sol'
  const runDefaults = { model, effort: 'medium' }
  for (const bad of [null, [], 'sol', {}, { effort: 'medium' }, { model: '' }, { model: 'bad model' },
    { model: 'a'.repeat(121) }, { model: [model] }, { model, effort: 2 }, { model, effort: 'bad effort' },
    { model, effort: 'a'.repeat(41) }, { model, approvalPolicy: 'never' }, { model, serviceTier: 'fast' }]) {
    await create({ runDefaults: bad }, 400)
  }
  await create({ kind: 'sticky', runDefaults }, 400)
  await create({ chatPreset: 'astra-ultra', runDefaults }, 400)
  await create({ chatPreset: 'unknown' }, 400)
  assert.deepEqual((await request(scope + 'board')).nodes, [])
  assert.deepEqual(await readdir(root), before)

  const original = await create({ title: 'Sol Normal', runDefaults })
  assert.deepEqual(original.runDefaults, runDefaults)
  const { node: fork } = await request(scope + 'chat/' + original.id + '/fork', {})
  assert.deepEqual(fork.runDefaults, runDefaults)
  const automatic = await create({ title: 'Automatic effort', runDefaults: { model } })
  assert.deepEqual(automatic.runDefaults, { model })
  const legacy = await create({ title: 'Legacy slot', chatPreset: 'sol-high' })
  assert.deepEqual(legacy.runDefaults, { model, effort: 'high' })
  const plain = await create({ title: 'Default' })
  assert.equal(plain.runDefaults, undefined)
  const restored = createBoard(root)
  for (const chat of [original, fork, automatic, legacy, plain]) {
    assert.deepEqual(restored.getNode(chat.id).runDefaults, chat.runDefaults)
  }
})
