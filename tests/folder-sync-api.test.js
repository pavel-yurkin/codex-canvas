import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, writeFile, readdir, rm, symlink, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Exercise the real HTTP router without touching the user's folders or Codex account.
test('opening a folder lays out nested frames, files and Codex chats without duplicates', { timeout: 20_000 }, async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'canvas-sync-api-'))
  const root = join(temporary, 'project')
  const sub = join(root, 'Research')
  let server
  try {
    await mkdir(sub, { recursive: true })
    await mkdir(join(root, 'node_modules'))
    await writeFile(join(root, 'Plan.md'), '# Project plan\n')
    await writeFile(join(root, 'data.csv'), 'x,y\n1,2\n')
    await writeFile(join(sub, 'Notes.md'), '# Nested note\n')
    await writeFile(join(root, '.secret'), 'private')
    await symlink(temporary, join(root, 'outside-link'), 'junction')
    const alias = join(temporary, 'chat-alias')
    await symlink(root, alias, 'junction')
    const fake = join(temporary, 'fake-codex.mjs')
    const launcher = join(temporary, 'fake-codex')
    await writeFile(launcher, '#!/bin/sh\nexec "$CANVAS_TEST_NODE" "$CANVAS_TEST_FAKE" "$@"\n', { mode: 0o700 })
    await writeFile(fake, `
import { createInterface } from 'node:readline';
const root = process.env.CANVAS_VAULT_DIR;
const direct = { id: 'thread-root', name: 'Research chat', cwd: root, preview: 'Discuss project scope' };
const nested = { id: 'thread-nested', name: 'Nested chat', cwd: root + '/Research' };
const outside = { id: 'thread-outside', name: 'Other project', cwd: root + '/..' };
const alias = { id: 'thread-alias', name: 'Alias', cwd: process.env.CANVAS_TEST_ALIAS };
const second = { ...alias, id: 'thread-second', name: 'Second' };
for await (const line of createInterface({input: process.stdin})) {
 const { id, method, params } = JSON.parse(line);
 if (id === undefined) continue;
 let result = {};
 if (method === 'thread/list') result = params.cursor
   ? { data: [second, outside, direct], nextCursor: null }
   : { data: [direct, nested, outside, alias], nextCursor: 'second' };
 else if (method === 'thread/read') result = { thread: { ...[direct,nested,outside,alias,second].find(t => t.id === params.threadId), turns: [{items: [{type:'userMessage',content:[{type:'text',text:'Question'}]},{type:'agentMessage',text:'Answer'}]}] } };
 else if (method !== 'initialize') throw Error('Unexpected request: ' + method);
 console.log(JSON.stringify({id,result}));
}
`)
    server = spawn(process.execPath, [fileURLToPath(new URL('../server/index.js', import.meta.url))], {
      env: { ...process.env, PORT: '0', CANVAS_VAULT_DIR: root, CANVAS_WORKSPACES_DIR: join(temporary, 'boards'),
        CANVAS_CODEX_BIN: process.platform === 'win32' ? fake : launcher,
        CANVAS_TEST_ALIAS: alias, CANVAS_TEST_NODE: process.execPath, CANVAS_TEST_FAKE: fake },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let diagnostics = ''
    server.stderr.on('data', data => { diagnostics += data })
    const base = await new Promise((resolve, reject) => {
      let stdout = ''
      server.stdout.on('data', data => {
        stdout += data
        const match = stdout.match(/http:\/\/127\.0\.0\.1:\d+/u)
        if (match) resolve(match[0])
      })
      server.once('error', reject)
      server.once('exit', code => reject(new Error(`Server exited (${code}): ${diagnostics}`)))
    })
    const request = async (path, method = 'GET', body) => {
      const response = await fetch(base + path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(6000) })
      const data = await response.json()
      assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(data)}`)
      return data
    }
    const initial = await request('/api/board')
    assert.deepEqual(initial.nodes.map(n => [n.kind, n.path]).sort(), [
      ['file', 'data.csv'], ['frame', 'Research'], ['markdown', 'Plan.md'], ['markdown', 'Research/Notes.md'],
    ].sort())
    const frame = initial.nodes.find(n => n.kind === 'frame')
    assert.equal(initial.nodes.find(n => n.path === 'Research/Notes.md').parentId, frame.id)
    const plan = initial.nodes.find(n => n.path === 'Plan.md')
    await request(`/api/nodes/${plan.id}`, 'PATCH', { x: 900, y: 120 })
    const catalog = await request('/api/project/chats')
    assert.deepEqual(catalog.chats.map(c => c.id), ['thread-root', 'thread-nested', 'thread-alias', 'thread-second'])
    const chats = catalog.nodes.filter(n => n.kind === 'chat')
    assert.equal(chats.length, 4)
    assert.equal(chats.find(n => n.threadId === 'thread-nested').parentId, frame.id)
    const chat = chats.find(n => n.threadId === 'thread-root')
    assert.equal(chat.threadId, 'thread-root')
    assert.equal(chat.deferredHistory, true)
    assert.equal(chat.path, undefined)
    assert.ok(!(await readdir(root)).includes('Research chat.md'), 'metadata sync must not write a transcript')
    // A previous scan must not authorize reading a thread after its directory moved.
    await unlink(alias)
    await symlink(temporary, alias, 'junction')
    const refused = await fetch(base + '/api/chat/' + chats.find(n => n.threadId === 'thread-alias').id + '/history', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    })
    assert.equal(refused.status, 404)
    const repeated = await request('/api/project/chats')
    assert.deepEqual(repeated.chats.map(c => c.id), ['thread-root', 'thread-nested'])
    assert.equal(repeated.nodes.find(n => n.threadId === 'thread-root').id, chat.id)
    const hydrated = await request(`/api/chat/${chat.id}/history`, 'POST', {})
    assert.equal(hydrated.id, chat.id)
    assert.equal(hydrated.deferredHistory, undefined)
    assert.deepEqual(hydrated.messages.map(m => m.text), ['Question', 'Answer'])
    assert.equal(hydrated.path, undefined)
    assert.ok(!(await readdir(root)).includes('Research chat.md'), 'hydration must not write a transcript')
    const current = await request('/api/board')
    assert.equal(current.nodes.length, 8)
    assert.equal(current.nodes.find(n => n.id === plan.id).x, 900)
    assert.equal(current.nodes.find(n => n.id === plan.id).y, 120)
    await request('/api/canvas')
    const child = await request('/api/workspaces', 'POST', { path: sub })
    const childBoard = await request(`/api/workspaces/${child.workspace.id}/board`)
    assert.deepEqual(childBoard.nodes.map(n => n.path), ['Notes.md'])
    const childCatalog = await request(`/api/workspaces/${child.workspace.id}/project/chats`)
    const childChat = childCatalog.nodes.find(n => n.kind === 'chat')
    assert.equal(childChat.threadId, 'thread-nested')
    const scope = `/api/workspaces/${child.workspace.id}`
    const deleted = await request(`${scope}/chat/${childChat.id}`, 'DELETE', {
      path: null, artifactPath: null, threadId: childChat.threadId,
    })
    assert.deepEqual(deleted.board.nodes, childBoard.nodes)
    const after = await request(scope + '/project/chats')
    assert.deepEqual(after.chats, [])
    assert.ok(!after.nodes.some(n => n.kind === 'chat'))
    assert.ok((await request('/api/project/chats')).chats.some(c => c.id === childChat.threadId))
  } finally {
    if (server && server.exitCode === null && server.signalCode === null) {
      server.kill()
      await once(server, 'exit')
    }
    await rm(temporary, { recursive: true, force: true })
  }
})
