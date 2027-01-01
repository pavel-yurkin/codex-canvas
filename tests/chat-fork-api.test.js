import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

test('forking a deferred chat preserves the source and resumes only the new Codex thread', { timeout: 20_000 }, async t => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'orbis-chat-fork-')))
  const project = join(temp, 'project')
  const folder = join(project, 'Research')
  const launcher = join(temp, 'fake-codex')
  const script = join(temp, 'mock.mjs')
  const log = join(temp, 'requests.jsonl')
  let server
  t.after(async () => {
    if (server && server.exitCode === null && server.signalCode === null) {
      server.kill()
      await once(server, 'exit')
    }
    await rm(temp, { recursive: true, force: true })
  })
  await mkdir(folder, { recursive: true })
  await writeFile(log, '')
  await writeFile(launcher, '#!/bin/sh\nexec "$CANVAS_TEST_NODE" "$CANVAS_TEST_FAKE" "$@"\n', { mode: 0o700 })
  await writeFile(script, `
    import { appendFileSync, existsSync, renameSync } from 'node:fs'
    import { createInterface } from 'node:readline'
    import { setTimeout } from 'node:timers/promises'
    const { CODEX_HOME: temp, CANVAS_TEST_CWD: cwd } = process.env
    const threads = new Map([['origin', { id: 'origin', name: 'Тема', cwd }]])
    const send = value => console.log(JSON.stringify(value))
    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method, params } = JSON.parse(line)
      if (id === undefined) continue
      appendFileSync(temp + '/requests.jsonl', line + '\\n')
      const thread = threads.get(params.threadId)
      let result = {}
      if (method === 'thread/list') result = { data: [...threads.values()] }
      if (method === 'thread/read' || method === 'thread/resume') {
        result = { thread: { ...thread, turns: [{ items: [
          { type: 'userMessage', content: [{ type: 'text', text: 'Question' }] },
          { type: 'agentMessage', text: 'Answer' },
        ] }] } }
      }
      if (method === 'thread/start' && params.ephemeral) result = {
        thread: { id: 'permission-probe-' + id, ephemeral: true },
        approvalPolicy: 'on-request', sandbox: { type: 'readOnly', networkAccess: false },
      }
      if (method === 'thread/unsubscribe') result = { status: 'unsubscribed' }
      if (method === 'thread/fork') {
        const fork = { ...thread, id: 'fork-' + threads.size }
        threads.set(fork.id, fork)
        result = { thread: fork }
        // Simulate the working folder moving after preflight but before persistence.
        if (existsSync(temp + '/move-source')) renameSync(cwd, temp + '/moved-folder')
      }
      if (method === 'thread/name/set') thread.name = params.name
      if (method === 'thread/archive') threads.delete(params.threadId)
      if (method === 'turn/start') result = { turn: { id: 'turn-' + id } }
      send({ id, result })
      if (method === 'turn/start') {
        while (!existsSync(temp + '/finish')) await setTimeout(10)
        send({ method: 'turn/completed', params: { threadId: params.threadId, turn: {
          ...result.turn, status: 'completed', items: [{ type: 'agentMessage', id: 'answer', text: 'New answer' }],
        } } })
      }
    }
  `)
  server = spawn(process.execPath, [fileURLToPath(new URL('../server/index.js', import.meta.url))], {
    env: { ...process.env, PORT: '0', CODEX_HOME: temp, CANVAS_VAULT_DIR: join(temp, 'legacy'),
      CANVAS_WORKSPACES_DIR: join(temp, 'boards'),
      CANVAS_CODEX_BIN: process.platform === 'win32' ? script : launcher, CANVAS_TEST_NODE: process.execPath,
      CANVAS_TEST_FAKE: script, CANVAS_TEST_CWD: folder },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const [line] = await once(createInterface({ input: server.stdout }), 'line', { signal: AbortSignal.timeout(6000) })
  let base = line.match(/http:\/\/127\.0\.0\.1:\d+/u)[0] + '/api'
  const request = (path, body, method = body ? 'POST' : 'GET') => fetch(base + path, { method,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) })
  async function json(path, body, status = 200, method) {
    const response = await request(path, body, method)
    const result = await response.json()
    assert.equal(response.status, status, path + ' ' + JSON.stringify(result))
    return result
  }
  const fork = (chat, status = 201) => json('/chat/' + chat.id + '/fork', {}, status)
  const { workspace } = await json('/workspaces', { path: project }, 201)
  base += '/workspaces/' + workspace.id
  const local = await json('/nodes', { kind: 'chat', title: 'Пустой' }, 201)
  const empty = await fork(local)
  assert.notEqual(empty.node.id, local.id)
  assert.equal(empty.node.threadId, undefined)
  assert.deepEqual(empty.node.messages, [])
  assert.equal(await readFile(log, 'utf8'), '')

  const { nodes } = await json('/project/chats')
  const origin = nodes.find(node => node.threadId === 'origin')
  assert.equal(origin.deferredHistory, true)
  const note = await json('/nodes', { kind: 'sticky', text: 'Linked context' }, 201)
  const incoming = { id: 'in', source: note.id, target: origin.id, label: 'source' }
  const outgoing = { id: 'out', source: origin.id, target: local.id }
  await json('/edges', { edges: [incoming, outgoing] }, 200, 'PUT')
  const { node, edges, frames, source } = await fork(origin)
  assert.equal(node.title, 'Тема · копия')
  assert.equal(node.threadId, 'fork-1')
  assert.equal(node.parentId, origin.parentId)
  assert.equal(node.x, origin.x + origin.width + 28)
  assert.equal(node.y, origin.y)
  assert.ok(frames.some(frame => frame.id === origin.parentId && frame.width > node.x + node.width))
  assert.equal(edges.length, 1)
  assert.notEqual(edges[0].id, incoming.id)
  assert.deepEqual(edges[0], { ...incoming, id: edges[0].id, target: node.id })
  assert.equal(source.id, origin.id)
  assert.equal(source.deferredHistory, undefined)
  assert.deepEqual(source.messages.map(m => m.text), ['Question', 'Answer'])
  assert.deepEqual(node.messages, source.messages)
  assert.equal(source.path, undefined)
  assert.equal(node.path, undefined)
  assert.deepEqual(await readdir(folder), [])
  const [second] = await Promise.all([fork(source), json('/project/chats')])
  assert.equal(second.source, undefined)
  assert.equal(second.node.title, 'Тема · копия 2')
  assert.equal(second.node.threadId, 'fork-2')
  assert.notDeepEqual([second.node.x, second.node.y], [node.x, node.y])

  const response = await request('/chat/' + node.id + '/send', { text: 'Continue' })
  assert.equal(response.status, 200)
  try {
    await fork(node, 409)
  } finally {
    await writeFile(join(temp, 'finish'), '')
  }
  const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line))
  assert.equal(events.at(-1).type, 'done')
  assert.deepEqual(events.at(-1).node.messages.map(m => m.text), ['Question', 'Answer', 'Continue', 'New answer'])

  await writeFile(join(temp, 'move-source'), '')
  await fork(source, 409)
  await rename(join(temp, 'moved-folder'), folder)
  const { chats } = await json('/project/chats')
  assert.deepEqual(chats.map(chat => chat.id), ['origin', 'fork-1', 'fork-2'])
  const board = await json('/board')
  assert.deepEqual(board.nodes.filter(n => n.threadId).map(n => n.id), [origin.id, node.id, second.node.id])
  assert.deepEqual(board.nodes.find(n => n.id === origin.id), source)
  assert.deepEqual(await readdir(folder), [])
  const calls = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
  const ids = method => calls.filter(call => call.method === method).map(call => call.params.threadId)
  assert.deepEqual(ids('thread/fork'), ['origin', 'origin', 'origin'])
  assert.deepEqual(ids('thread/archive'), ['fork-3'])
  assert.deepEqual(calls.filter(call => call.method === 'thread/start').map(call => call.params.ephemeral), [true])
  assert.deepEqual(ids('thread/resume'), ['fork-1'])
  assert.deepEqual(ids('turn/start'), ['fork-1'])
  assert.match(calls.find(call => call.method === 'turn/start').params.input[0].text, /Linked context/)
})
