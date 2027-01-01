import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

test('A steer appends to the active Codex turn and stays ordered across completion and reopen', { timeout: 20_000 }, async t => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'orbiwise-chat-steer-')))
  const project = join(temp, 'Project')
  const other = join(temp, 'Other')
  const nativeHistory = join(temp, 'native.json')
  const fake = join(temp, 'fake-codex.mjs')
  let server, base
  async function stop() {
    if (server?.exitCode === null && server.signalCode === null) {
      const stopped = once(server, 'exit')
      server.kill()
      await stopped
    }
  }
  t.after(async () => {
    await stop()
    await rm(temp, { recursive: true, force: true, maxRetries: 5 })
  })

  await Promise.all([mkdir(project), mkdir(other)])
  await writeFile(fake, `#!/usr/bin/env node
import assert from 'node:assert/strict'
import { createInterface } from 'node:readline'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
const file = process.env.TEST_NATIVE_HISTORY
let thread = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
const send = value => console.log(JSON.stringify(value))
const persist = () => writeFileSync(file, JSON.stringify(thread))
const user = (input, index) => ({ type: 'userMessage', id: 'user-' + index, content: input })
const wanted = () => ({ network: { enabled: true }, fileSystem: { write: [join(thread.cwd, 'Cache')] } })
const reviewed = new Set()
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, result: reply } = JSON.parse(line)
  if (id === undefined) continue
  if (!method) {
    if (id === 'permissions-accepted') {
      assert.deepEqual(reply, { permissions: wanted(), scope: 'turn' })
      reviewed.add(id)
    } else if (id === 'unsupported-permissions') {
      assert.deepEqual(reply, { permissions: {}, scope: 'turn' })
      reviewed.add(id)
    } else if (id === 'command-with-permissions') {
      assert.deepEqual(reply, { decision: 'accept' })
      reviewed.add(id)
    }
    continue
  }
  let result = {}
  if (method === 'thread/start') {
    assert.equal(thread, null, 'Steering must never start another thread')
    thread = { id: 'steer-thread', cwd: params.cwd, name: null, turns: [] }
    result = { thread }
  } else if (method === 'thread/name/set') {
    thread.name = params.name
  } else if (method === 'thread/read' || method === 'thread/resume') {
    result = { thread }
  } else if (method === 'turn/start') {
    assert.equal(thread.turns.length, 0, 'Steering must never start another turn')
    const turn = { id: 'actual-turn', status: 'inProgress', items: [user(params.input, 0)] }
    thread.turns.push(turn)
    persist()
    result = { turn }
  } else if (method === 'turn/steer') {
    assert.deepEqual(Object.keys(params).sort(), ['expectedTurnId', 'input', 'threadId'])
    assert.equal(params.threadId, thread.id)
    const [turn] = thread.turns
    assert.equal(params.expectedTurnId, turn.id)
    const prompt = params.input[0].text
    if (prompt === 'rejected') {
      send({ id, error: { code: -32602, message: 'No matching active turn' } })
      continue
    }
    const index = turn.items.length
    turn.items.push(user(params.input, index))
    if (prompt === 'final steer') {
      assert.deepEqual([...reviewed].sort(), ['command-with-permissions', 'permissions-accepted', 'unsupported-permissions'])
      turn.items.push({ type: 'agentMessage', id: 'answer', phase: 'final_answer', text: 'Finished.' })
      turn.status = 'completed'
      persist()
      // The completed notification can precede this in-flight steering ack.
      send({ method:'turn/completed', params:{ threadId:thread.id, turn } })
      await delay(120)
    } else {
      persist()
    }
    result = { turnId: turn.id }
  }
  send({ id, result })
  if (method === 'turn/start') {
    const request = { method: 'item/permissions/requestApproval', params: {
      threadId: thread.id, turnId: result.turn.id, itemId: 'cache-access', cwd: thread.cwd,
    } }
    send({ ...request, id: 'permissions-accepted', params: { ...request.params, permissions: wanted() } })
    send({ ...request, id: 'unsupported-permissions', params: { ...request.params,
      permissions: { fileSystem: { write: ['relative-cache'] } },
    } })
    send({ ...request, id: 'command-with-permissions', method: 'item/commandExecution/requestApproval', params: {
      ...request.params, command: 'mock editor command', additionalPermissions: {
        fileSystem: { entries: [{ path: { type: 'path', path: join(thread.cwd, 'Assets') }, access: 'read' }] },
      },
    } })
  }
}
`, { mode: 0o700 })

  async function start() {
    server = spawn(process.execPath, [fileURLToPath(new URL('../server/index.js', import.meta.url))], {
      env: { ...process.env, PORT: '0', CANVAS_VAULT_DIR: join(temp, 'legacy'), CANVAS_WORKSPACES_DIR: join(temp, 'boards'),
        CODEX_HOME: temp, CANVAS_CODEX_BIN: fake, TEST_NATIVE_HISTORY: nativeHistory },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const [line] = await once(createInterface({ input: server.stdout }), 'line', { signal: AbortSignal.timeout(6000) })
    base = line.match(/http:\/\/127\.0\.0\.1:\d+/u)[0] + '/api'
  }
  function request(path, method, body) {
    return fetch(base + path, { method, headers: body && { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(8000) })
  }
  async function json(path, method, body, status = 200) {
    const response = await request(path, method, body)
    const payload = await response.json()
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(payload)}`)
    return payload
  }

  await start()
  const { workspace } = await json('/workspaces', 'POST', { path: project }, 201)
  const { workspace: different } = await json('/workspaces', 'POST', { path: other }, 201)
  const scope = '/workspaces/' + workspace.id
  const chat = await json(scope + '/nodes', 'POST', { kind: 'chat', title: 'Steering test' }, 201)
  const note = await json(scope + '/nodes/import', 'POST', {
    kind: 'markdown', name: 'Source.md', data: Buffer.from('# Linked context').toString('base64'),
  }, 201)
  await json(scope + '/edges', 'PUT', { edges: [{ id: 'link', source: note.id, target: chat.id }] })
  const path = scope + '/chat/' + chat.id
  const image = name => ({ name, data: png })
  const response = await request(path + '/send', 'POST', { text: 'original', images: [image('original.png')] })
  assert.equal(response.status, 200)
  const stream = createInterface({ input: Readable.fromWeb(response.body) })[Symbol.asyncIterator]()
  const events = []
  // Do not iterate with a loop that closes the iterator when it returns.
  async function waitFor(predicate) {
    for (;;) {
      const line = await stream.next()
      assert.equal(line.done, false, 'Expected another chat stream event')
      const event = JSON.parse(line.value)
      events.push(event)
      if (predicate(event)) return event
    }
  }
  const { turnId } = await waitFor(event => event.type === 'turn')
  assert.equal(turnId, 'actual-turn')
  const initialNode = events.find(event => event.type === 'node').node
  assert.deepEqual(initialNode.messages.map(item => item.text), ['original'])

  const { approval } = await waitFor(event => event.type === 'approval' && !event.approval.resolved)
  assert.equal(approval.kind, 'permissions')
  assert.equal(approval.permissionNetwork, true)
  assert.deepEqual(approval.permissionPaths, [{ path: join(project, 'Cache'), access: 'write' }])
  assert.deepEqual(await json(path + '/approval', 'POST', { id: approval.id, decision: 'accept' }), { resolved: true })
  await json(path + '/approval', 'POST', { id: approval.id, decision: 'accept' }, 409)
  const commandApproval = (await waitFor(event => event.type === 'approval' && event.approval.kind === 'command')).approval
  assert.deepEqual(commandApproval.permissionPaths, [{ path: join(project, 'Assets'), access: 'read' }])
  assert.deepEqual(await json(path + '/approval', 'POST', { id: commandApproval.id, decision: 'accept' }), { resolved: true })

  async function checkSourceRemovalBlocked() {
    const error = await json(scope + '/nodes/' + note.id + '/file', 'DELETE', { path: note.path }, 409)
    assert.match(error.message, /активного запроса Codex/u)
  }
  await checkSourceRemovalBlocked()
  const { edges } = await json(scope + '/edges', 'PUT', { edges: [] })
  assert.deepEqual(edges, [])
  await checkSourceRemovalBlocked()

  const attachmentDirectory = join(project, dirname(initialNode.messages[0].images[0].path))
  const steer = (text, images, id = turnId, status = 200) => json(path + '/steer', 'POST', { turnId: id, text, images }, status)

  await steer('wrong turn', undefined, 'different-turn', 409)
  await steer('', [], turnId, 400)
  await json('/workspaces/' + different.id + '/chat/' + chat.id + '/steer', 'POST', { turnId, text: 'wrong folder' }, 404)
  await steer('rejected', [image('rejected.png')], turnId, 409)
  assert.equal((await readdir(attachmentDirectory)).length, 1)

  assert.deepEqual(await steer('first steer', [image('first.png')]), { turnId })
  const first = await waitFor(event => event.type === 'node')
  assert.deepEqual(first.node.messages.map(item => item.text), ['original', 'first steer'])
  assert.deepEqual(await steer('', [image('image-only.png')]), { turnId })
  const imageOnly = await waitFor(event => event.type === 'node')
  assert.equal(imageOnly.node.messages.at(-1).images[0].name, 'image-only.png')

  const finalSteer = steer('final steer', [image('final.png')])
  const closed = await waitFor(event => event.type === 'turn')
  assert.equal(closed.turnId, null)
  await steer('too late', undefined, turnId, 409)
  assert.deepEqual(await finalSteer, { turnId })
  const final = await waitFor(event => event.type === 'node')
  const done = await waitFor(event => event.type === 'done')
  assert.equal((await stream.next()).done, true)
  assert.deepEqual(final.node.messages.map(item => item.text), ['original', 'first steer', '', 'final steer'])
  assert.deepEqual(done.node.messages.map(item => item.text), ['original', 'first steer', '', 'final steer', 'Finished.'])
  assert.deepEqual(events.filter(event => event.type === 'turn').map(event => event.turnId), [turnId, null])
  const native = JSON.parse(await readFile(nativeHistory, 'utf8'))
  assert.equal(native.turns.length, 1)
  assert.match(native.turns[0].items[0].content[0].text, /Linked context/u)
  for (const [index, text] of ['first steer', '', 'final steer'].entries()) {
    const { content } = native.turns[0].items[index + 1]
    assert.deepEqual(content.slice(0, -1), text ? [{ type: 'text', text }] : [])
    const upload = content.at(-1)
    assert.equal(upload.type, 'localImage')
    assert.ok(isAbsolute(upload.path))
    assert.equal((await readFile(upload.path)).toString('base64'), png)
  }
  assert.deepEqual((await readdir(project)).filter(name => name.endsWith('.md')), ['Source.md'])
  assert.equal((await readdir(attachmentDirectory)).length, 4)
  await steer('after completion', undefined, turnId, 409)

  await stop()
  await start()
  const reopened = await json(path + '/history', 'POST', {})
  assert.deepEqual(reopened.messages.map(item => item.text), done.node.messages.map(item => item.text))
  assert.deepEqual(reopened.messages.slice(0, 4).map(item => item.images?.map(image => image.name)), [
    ['original.png'], ['first.png'], ['image-only.png'], ['final.png'],
  ])
})
