import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { stateFileName } from '../server/board.js'
import { createWorkspaceRegistry } from '../server/workspaces.js'
import { tryFileSymlink } from './fs-fixtures.js'

const marker = path => '\uE200visualize\uE202' + JSON.stringify({ path }) + '\uE201'

async function seedLegacyHistory(board) {
  const { root, ...state } = board.get()
  for (const chat of state.nodes.filter(node => node.kind === 'chat' && !node.deferredHistory && node.messages.length)) {
    const file = join(board.getChatFolder(chat.id), chat.id + '.md')
    chat.path = relative(root, file).replaceAll('\\', '/')
    await writeFile(file, chat.messages.map(({ role, text }) => `## ${role === 'assistant' ? 'Codex' : 'Вы'}\n\n${text}\n`).join('\n'))
  }
  await writeFile(join(root, stateFileName), JSON.stringify(state))
}

async function fixture(t) {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'orbis-visualization-')))
  let server
  t.after(async () => {
    if (server?.kill()) await once(server, 'exit')
    await rm(temp, { recursive: true, force: true })
  })
  const vault = join(temp, 'legacy')
  const project = join(temp, 'Project')
  const storage = join(project, 'boards')
  await mkdir(project)
  const registry = createWorkspaceRegistry(vault, storage)
  const { id } = registry.attach(project)
  const { board } = registry.open(id)

  async function start(...legacyBoards) {
    await Promise.all([board, ...legacyBoards].map(seedLegacyHistory))
    server = spawn(process.execPath, [fileURLToPath(new URL('../server/index.js', import.meta.url))], {
      env: { ...process.env, PORT: '0', CANVAS_VAULT_DIR: vault, CANVAS_WORKSPACES_DIR: storage,
        CODEX_HOME: join(temp, 'codex'), CANVAS_CODEX_BIN: join(temp, 'no-codex') },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const [line] = await once(createInterface({ input: server.stdout }), 'line', { signal: AbortSignal.timeout(6000) })
    const base = line.match(/http:\/\/127\.0\.0\.1:\d+/u)[0]
    return (chat, path, scope = '/workspaces/' + id) =>
      fetch(base + '/api' + scope + '/chat/' + chat.id + '/visualization?' + new URLSearchParams({ path }),
        { signal: AbortSignal.timeout(5000) })
  }
  return { temp, project, vault, registry, board, start }
}

test('chat previews serve self-contained HTML from saved replies, scoped to the chat and folder', async t => {
  const { project, vault, registry, board, start } = await fixture(t)
  const frame = board.create({ kind: 'frame', title: 'Отчёты' })
  const other = board.create({ kind: 'chat', parentId: frame.id })
  const filename = 'Игра №1 & 2.html'
  const absolute = join(project, 'chart.htm')
  const { nodes } = board.syncFolder({ excludedRoots: registry.privateRoots(project), threads: [
    { id: 'loaded', folder: frame.path },
    { id: 'unopened', folder: frame.path, preview: marker(filename) },
  ] })
  const chat = nodes.find(node => node.threadId === 'loaded')
  const unopened = nodes.find(node => node.threadId === 'unopened')
  assert.ok(chat.deferredHistory)
  const html = '<!doctype html><style>body{margin:0}</style><p>График</p><script>window.count=1</script>'
  await writeFile(join(project, frame.path, filename), html)
  await writeFile(join(project, filename), 'Wrong folder')
  await writeFile(absolute, html)
  board.hydrateThread(chat.id, [{ role: 'assistant', text: 'Графики\n' + marker(filename) + '\n' + marker(absolute) }])
  board.appendMessage(other.id, { role: 'user', text: marker(filename) })
  board.appendMessage(other.id, { role: 'assistant', text: '[Ссылка](' + absolute + ')' })

  const legacy = registry.open('default').board
  const oldChat = legacy.create({ kind: 'chat' })
  legacy.appendMessage(oldChat.id, { role: 'assistant', text: marker(filename) })
  await writeFile(join(vault, filename), 'Legacy')
  const get = await start(legacy)
  for (const path of [filename, absolute]) {
    const response = await get(chat, path)
    assert.equal(response.status, 200)
    assert.equal(await response.text(), html)
    assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8')
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
    const policy = response.headers.get('content-security-policy').split('; ')
    for (const directive of ['sandbox allow-scripts', "default-src 'none'", "frame-ancestors 'self'",
      "connect-src 'none'", "frame-src 'none'", "form-action 'none'", "base-uri 'none'",
      "script-src 'unsafe-inline'", "style-src 'unsafe-inline'", 'img-src data:', 'font-src data:']) {
      assert.ok(policy.includes(directive), directive)
    }
    assert.equal((await get(other, path)).status, 404)
  }
  assert.equal((await get(chat, join(project, frame.path, filename))).status, 404)
  assert.equal((await get(unopened, filename)).status, 404)
  assert.equal((await get(frame, absolute)).status, 404)
  assert.equal((await get(chat, filename, '')).status, 404)
  assert.equal(await (await get(oldChat, filename, '')).text(), 'Legacy')
})

test('even explicitly referenced previews cannot expose hidden, external, linked or invalid files', async t => {
  const { temp, project, board, start } = await fixture(t)
  const chat = board.create({ kind: 'chat' })
  const outside = join(temp, 'outside.html')
  await writeFile(outside, 'secret')
  await writeFile(join(project, 'local.html'), 'secret')
  for (const folder of ['.hidden', 'node_modules', 'chat_archive', 'chat-images-123', 'boards']) {
    await mkdir(join(project, folder), { recursive: true })
    await writeFile(join(project, folder, 'file.html'), 'secret')
  }
  await writeFile(join(project, '.file.html'), 'secret')
  await writeFile(join(project, 'note.md'), 'secret')
  await mkdir(join(project, 'folder.html'))
  const linked = tryFileSymlink(t, join(project, 'local.html'), join(project, 'alias.html'))
  await symlink(temp, join(project, 'redirect'), 'junction')
  await writeFile(join(project, 'big.html'), Buffer.alloc(2 * 1024 * 1024 + 1, 65))
  await writeFile(join(project, 'bad.html'), Buffer.from([255, 254, 0]))
  const forbidden = [outside, '../outside.html', 'folder.html/../local.html', 'redirect/outside.html',
    '.file.html', '.hidden/file.html', 'node_modules/file.html', 'chat_archive/file.html',
    'chat-images-123/file.html', 'boards/file.html', 'BOARDS/file.html', 'note.md', 'folder.html', 'missing.html']
  if (linked) forbidden.push('alias.html')
  const cases = [...forbidden.map(path => [path, 404]), ['big.html', 413], ['bad.html', 415]]
  board.appendMessage(chat.id, { role: 'assistant', text: cases.map(([path]) => marker(path)).join('\n') })
  const get = await start()
  for (const [path, status] of cases) {
    const response = await get(chat, path)
    assert.equal(response.status, status, path)
    const error = await response.text()
    assert.match(error, /Не удалось открыть визуализацию/u)
    assert.ok(!error.includes(temp) && !error.includes('secret') && !error.includes(path))
  }
})
