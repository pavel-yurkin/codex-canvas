import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { createCodexBridge, modelSpeedTier } from '../server/codex.js'

test('Fast and Ultrafast are independent capabilities in modern and legacy catalogs', () => {
  const legacy = { additionalSpeedTiers: ['fast', 'ultrafast'] }
  const both = { serviceTiers: [{ id: 'priority', name: 'Fast' }, { id: 'ultrafast', name: 'Ultrafast' }] }
  for (const model of [legacy, both]) {
    assert.equal(modelSpeedTier(model, 'fast'), 'priority')
    assert.equal(modelSpeedTier(model, 'ultrafast'), 'ultrafast')
  }
  assert.equal(modelSpeedTier({ serviceTiers: [{ id: 'fast' }] }, 'fast'), 'fast')
  assert.equal(modelSpeedTier({ ...legacy, serviceTiers: [{ id: 'ultrafast' }] }, 'fast'), undefined)
  assert.equal(modelSpeedTier({ ...legacy, serviceTiers: [{ id: 'priority' }] }, 'ultrafast'), undefined)
  assert.equal(modelSpeedTier({ additionalSpeedTiers: ['fast'] }, 'ultrafast'), undefined)
  assert.equal(modelSpeedTier({}, 'fast'), undefined)
  assert.equal(modelSpeedTier(undefined, 'ultrafast'), undefined)
})

test('Windows folder cleanup unloads only idle threads in the folder and allows resuming them', {
  skip: process.platform !== 'win32', timeout: 10_000,
}, async t => {
  const temp = await mkdtemp(join(tmpdir(), 'canvas-chat-unload-'))
  const fake = join(temp, 'mock.mjs')
  const log = join(temp, 'closed.txt')
  const codex = createCodexBridge({ binary: fake })
  t.after(() => rm(temp, { recursive: true, force: true, maxRetries: 5 }))
  try {
    await writeFile(fake, `
      import { appendFileSync } from 'node:fs'
      import { createInterface } from 'node:readline'
      const send = value => console.log(JSON.stringify(value))
      const loaded = new Set()
      for await (const line of createInterface({ input: process.stdin })) {
        const { id, method, params } = JSON.parse(line)
        if (id === undefined) continue
        let result = {}
        if (method === 'thread/resume') {
          loaded.add(params.threadId)
          result = { thread: { id: params.threadId } }
        }
        if (method === 'thread/start' && params.ephemeral) result = {
          thread: { id: 'permission-probe-' + id, ephemeral: true },
          approvalPolicy: 'on-request', sandbox: { type: 'readOnly', networkAccess: false },
        }
        if (method === 'turn/start') result = { turn: { id: 'turn-' + id } }
        const probe = params.threadId?.startsWith('permission-probe-')
        if (method === 'thread/unsubscribe') result = { status: probe || loaded.delete(params.threadId) ? 'unsubscribed' : 'notLoaded' }
        send({ id, result })
        if (method === 'turn/start') setTimeout(() => send({ method: 'turn/completed', params: {
          threadId: params.threadId, turn: { ...result.turn, status: 'completed', items: [] }
        } }), 100)
        if (result.status === 'unsubscribed' && !probe) setTimeout(() => {
          appendFileSync(${JSON.stringify(log)}, params.threadId + '\\n')
          send({ method: 'thread/closed', params: { threadId: params.threadId } })
        }, 10)
      }
    `)
    const folder = join(temp, 'project')
    const run = (threadId, folder, onTurnStarted) => codex.run({ threadId, folder, prompt: 'test', onTurnStarted })
    await run('nested', join(folder, 'child'))
    await run('sibling', join(temp, 'project-other'))
    let release
    await run('active', folder, () => { release = codex.releaseIdleFolderThreads(folder) })
    assert.equal(await release, true)
    assert.equal(await readFile(log, 'utf8'), 'nested\n')
    assert.equal(await codex.releaseIdleFolderThreads(folder), true)
    assert.equal(await readFile(log, 'utf8'), 'nested\nactive\n')
    assert.equal(await codex.releaseIdleFolderThreads(folder), false)
    await run('nested', join(folder, 'child'))
    assert.equal(await codex.releaseIdleFolderThreads(folder), true)
    assert.equal(await readFile(log, 'utf8'), 'nested\nactive\nnested\n')
  } finally {
    codex.close()
  }
})

test('chat API switches speed and inherits Codex permissions across execution and planning', { timeout: 15_000 }, async t => {
  const temp = await mkdtemp(join(tmpdir(), 'canvas-chat-speed-'))
  const root = join(temp, 'project')
  const launcher = join(temp, 'fake-codex')
  const fake = join(temp, 'mock.mjs')
  const log = join(temp, 'requests.jsonl')
  const nativeSandbox = { type: 'workspaceWrite', writableRoots: [root], networkAccess: true }
  let server
  t.after(async () => {
    if (server && server.exitCode === null && server.signalCode === null) {
      server.kill()
      await once(server, 'exit')
    }
    await rm(temp, { recursive: true, force: true })
  })
  await writeFile(launcher, '#!/bin/sh\nexec "$CANVAS_TEST_NODE" "$CANVAS_TEST_FAKE" "$@"\n', { mode: 0o700 })
  await writeFile(fake, `
    import { appendFileSync } from 'node:fs'
    import { createInterface } from 'node:readline'
    if (process.platform === 'win32' && process.env.CODEX_WINDOWS_REGISTERED_CORE) process.exit(1)
    const send = value => console.log(JSON.stringify(value))
    let probes = 0
    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method, params } = JSON.parse(line)
      if (id === undefined) continue
      appendFileSync(process.env.CANVAS_TEST_LOG, line + '\\n')
      let result = {}
      if (method === 'model/list') {
        result = { data: [
          { id: 'main', model: 'model-a', isDefault: true, serviceTiers: [{ id: 'priority', name: 'Fast' }] },
          { id: 'base', model: 'model-b', serviceTiers: [] },
          { id: 'other', model: 'model-c', serviceTiers: [{ id: 'priority', name: 'Fast' }, { id: 'ultrafast', name: 'Ultrafast' }] },
          { id: 'legacy', model: 'model-d', additionalSpeedTiers: ['fast', 'ultrafast'] }
        ] }
      }
      if (method === 'thread/start' && params.ephemeral) {
        probes++
        result = {
          thread: { id: 'permission-probe-' + probes, ephemeral: true },
          approvalPolicy: 'on-request', approvalsReviewer: 'auto_review', sandbox: ${JSON.stringify(nativeSandbox)},
          ...(probes === 3 ? {} : { activePermissionProfile: { id: 'project-default' } })
        }
      } else if (method === 'thread/start' || method === 'thread/resume') {
        result = { model: params.model || 'model-b', thread: { id: 'demo' } }
      }
      if (method === 'thread/unsubscribe') result = { status: 'unsubscribed' }
      if (method === 'turn/start') result = { turn: { id: 'turn-' + id } }
      send({ id, result })
      if (method === 'turn/start') send({ method: 'turn/completed', params: {
        threadId: params.threadId, turn: { ...result.turn, status: 'completed', items: [{ type: 'agentMessage', id: 'a', text: 'OK' }] }
      } })
    }
  `)
  server = spawn(process.execPath, [fileURLToPath(new URL('../server/index.js', import.meta.url))], {
    env: { ...process.env, PORT: '0', CODEX_HOME: temp, CANVAS_VAULT_DIR: root, CANVAS_WORKSPACES_DIR: join(temp, 'boards'),
      CODEX_WINDOWS_REGISTERED_CORE: '1',
      CANVAS_CODEX_BIN: process.platform === 'win32' ? fake : launcher,
      CANVAS_TEST_NODE: process.execPath, CANVAS_TEST_FAKE: fake, CANVAS_TEST_LOG: log },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const lines = createInterface({ input: server.stdout })
  const [line] = await once(lines, 'line', { signal: AbortSignal.timeout(6000) })
  const base = line.match(/http:\/\/127\.0\.0\.1:\d+/u)[0]
  const request = (path, body) => fetch(base + '/api/' + path, { method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) })
  const { models } = await (await request('models')).json()
  assert.deepEqual(models.map(model => model.supportsFast), [true, false, true, true])
  assert.deepEqual(models.map(model => model.supportsUltrafast), [false, false, true, true])
  assert.equal(models[0].serviceTiers[0].id, 'priority')
  const chat = await (await request('nodes', { kind: 'chat', title: 'Preview', x: 10, y: 10 })).json()
  const send = options => request('chat/' + chat.id + '/send', { text: 'Hello', ...options })
  for (const options of [{ serviceTier: 'ultrafast' }, { serviceTier: 'fast', model: 'model-b' },
    { serviceTier: 'fast', model: 'unknown' }, { serviceTier: 'ultrafast', model: 'model-a' },
    { serviceTier: 'invalid', model: 'model-c' }]) {
    const response = await send(options)
    assert.equal(response.status, 400)
    assert.match((await response.json()).message, /ускорени/iu)
  }
  const invalidApproval = await send({ approvalPolicy: 'invalid' })
  assert.equal(invalidApproval.status, 400)
  assert.match((await invalidApproval.json()).message, /подтверждений/iu)
  assert.deepEqual((await (await request('board')).json()).nodes[0].messages, [])
  for (const options of [{ serviceTier: 'fast', effort: 'high' },
    { serviceTier: 'default', model: 'model-b', effort: 'low', mode: 'plan', approvalPolicy: 'on-request' },
    { serviceTier: 'fast', model: 'model-c', effort: 'medium' },
    { serviceTier: 'ultrafast', model: 'model-c', effort: 'medium', approvalPolicy: 'on-request' },
    { serviceTier: 'default', model: 'model-c', effort: 'medium', approvalPolicy: 'never' },
    { serviceTier: 'ultrafast', model: 'legacy' }, {}]) {
    const response = await send(options)
    const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line))
    assert.equal(events.at(-1).type, 'done', JSON.stringify(events.at(-1)))
  }
  const requests = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
  const turns = requests.filter(r => r.method === 'turn/start').map(r => r.params)
  assert.deepEqual(turns.map(p => [p.threadId, p.model, p.effort, p.serviceTierForTurn]), [
    ['demo', 'model-a', 'high', 'priority'], ['demo', 'model-b', 'low', 'default'],
    ['demo', 'model-c', 'medium', 'priority'], ['demo', 'model-c', 'medium', 'ultrafast'],
    ['demo', 'model-c', 'medium', 'default'], ['demo', 'model-d', undefined, 'ultrafast'],
    ['demo', undefined, undefined, undefined],
  ])
  assert.equal(turns[1].collaborationMode.settings.model, 'model-b')
  assert.equal(turns[1].collaborationMode.settings.reasoning_effort, 'low')
  assert.equal(turns[2].collaborationMode.mode, 'default')
  assert.equal(requests.some(r => Object.hasOwn(r.params, 'serviceTier')), false, 'no persistent speed changes')
  assert.deepEqual(requests.filter(r => r.method === 'thread/resume').map(r => r.params.model),
    ['model-b', 'model-c', 'model-c', 'model-c', 'model-d', undefined])

  const permissionSettings = params => Object.fromEntries(
    ['sandbox', 'sandboxPolicy', 'permissions', 'approvalPolicy', 'approvalsReviewer']
      .filter(field => Object.hasOwn(params, field)).map(field => [field, params[field]]),
  )
  const starts = requests.filter(r => r.method === 'thread/start').map(r => r.params)
  const probes = starts.filter(params => params.ephemeral)
  assert.equal(starts.length, 6)
  assert.equal(probes.length, 5)
  assert.ok(probes.every(params => params.cwd === starts[0].cwd))
  assert.deepEqual(starts.map(permissionSettings), starts.map(() => ({})))
  assert.deepEqual(requests.filter(r => r.method === 'thread/unsubscribe').map(r => r.params.threadId),
    probes.map((_, i) => 'permission-probe-' + (i + 1)))
  const inherited = { permissions: 'project-default', approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' }
  assert.deepEqual(turns.map(permissionSettings), [
    {},
    { sandboxPolicy: { type: 'readOnly', networkAccess: false }, approvalPolicy: 'never' },
    inherited,
    { ...inherited, approvalsReviewer: 'user' },
    { sandboxPolicy: nativeSandbox, approvalPolicy: 'never', approvalsReviewer: 'auto_review' },
    inherited,
    inherited,
  ])
})
