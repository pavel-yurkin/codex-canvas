import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { stateFileName } from '../server/board.js'
import { seedLegacyChat } from './fs-fixtures.js'

const nativeTitle = 'План прогулки'
const userText = 'Составь короткий маршрут по району.'
const reply = 'Начните у старого моста.'
const refusedText = 'Неотправленный черновик'
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const contextPrefix = 'Connected canvas sources (reference JSON):\n'
const legacySource = { kind: 'link', title: 'Прежний контекст', url: 'https://example.com/guidance' }

test('Codex is the source of chat history until a Markdown export is requested', { timeout: 30_000 }, async t => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'orbiwise-chat-history-')))
  const project = join(temp, 'project')
  const cwd = join(project, 'Маршруты')
  const nativeHome = join(temp, 'native')
  const nativeHistory = join(nativeHome, 'threads.json')
  const fake = join(temp, 'fake-codex.mjs')
  let server
  let base
  async function stopServer() {
    if (server?.exitCode === null && server.signalCode === null) {
      const stopped = once(server, 'exit')
      server.kill()
      await stopped
    }
  }
  t.after(async () => {
    await stopServer()
    await rm(temp, { recursive: true, force: true, maxRetries: 5 })
  })

  await mkdir(cwd, { recursive: true })
  await mkdir(nativeHome)
  const legacy = seedLegacyChat(project, {
    title: 'История', path: 'История.md', threadId: 'legacy-thread',
    messages: [{ role: 'user', text: 'Ранее сохранённый вопрос.' }],
  })
  const legacyText = await readFile(join(project, legacy.path), 'utf8')
  await writeFile(nativeHistory, JSON.stringify([
    { id: 'legacy-thread', cwd: project, name: legacy.title, turns: [{ items: [
      { type: 'userMessage', content: [
        { type: 'text', text: contextPrefix + JSON.stringify({ sources: [legacySource], truncated: false }) },
        { type: 'text', text: legacy.messages[0].text },
      ] },
    ] }] },
    { id: 'native-import', cwd, name: 'Чат из Codex', turns: [{ items: [
      { type: 'userMessage', content: [{ type: 'text', text: 'Что уже обсуждали?' }] },
      { type: 'agentMessage', text: 'Дорогу к мосту.' },
    ] }] },
  ]))
  await writeFile(fake, `#!/usr/bin/env node
import { createInterface } from 'node:readline'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const storage = join(process.env.CODEX_HOME, 'threads.json')
const saved = JSON.parse(readFileSync(storage, 'utf8'))
const threads = new Map(saved.map(thread => [thread.id, thread]))
const persist = () => writeFileSync(storage, JSON.stringify([...threads.values()].filter(thread => !thread.ephemeral)))
const send = value => console.log(JSON.stringify(value))
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) continue
  const thread = threads.get(params.threadId)
  let result = {}
  if (method === 'thread/list') result = { data: [...threads.values()].filter(item => !item.ephemeral) }
  if (method === 'thread/read' || method === 'thread/resume') result = { thread }
  if (method === 'thread/start') {
    const newThread = { id: 'thread-' + threads.size, cwd: params.cwd, name: null, turns: [], ephemeral: !!params.ephemeral }
    threads.set(newThread.id, newThread)
    persist()
    result = { thread: newThread, approvalPolicy: 'on-request', sandbox: { type: 'readOnly', networkAccess: false } }
  }
  if (method === 'thread/unsubscribe' && thread?.ephemeral) {
    threads.delete(thread.id)
    result = { status: 'unsubscribed' }
  }
  if (method === 'thread/name/set') {
    thread.name = params.name
    persist()
  }
  if (method === 'turn/start') {
    if (params.input.some(item => item.text === ${JSON.stringify(refusedText)})) {
      send({ id, error: { code: -32603, message: 'Test Codex rejected the turn' } })
      continue
    }
    const answer = { type: 'agentMessage', id: 'answer-' + id, phase: 'final_answer',
      text: thread.ephemeral ? ${JSON.stringify(JSON.stringify({ title: nativeTitle }))} : ${JSON.stringify(reply)} }
    const turn = { id: 'turn-' + id, status: 'completed', items: [{ type: 'userMessage', content: params.input }, answer] }
    thread.turns.push(turn)
    persist()
    send({ id, result: { turn: { id: turn.id } } })
    send({ method: 'turn/completed', params: { threadId: thread.id, turn } })
    continue
  }
  send({ id, result })
}
`, { mode: 0o700 })

  async function startServer() {
    server = spawn(process.execPath, [fileURLToPath(new URL('../server/index.js', import.meta.url))], {
      env: { ...process.env, PORT: '0', CANVAS_VAULT_DIR: join(temp, 'legacy'), CANVAS_WORKSPACES_DIR: join(temp, 'boards'),
        CODEX_HOME: nativeHome, CANVAS_CODEX_BIN: fake },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const [line] = await once(createInterface({ input: server.stdout }), 'line', { signal: AbortSignal.timeout(6000) })
    base = line.match(/http:\/\/127\.0\.0\.1:\d+/u)[0] + '/api'
  }
  let scope = ''
  const request = (path, method, body) => fetch(base + scope + path, { method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
  })
  async function json(path, method = 'GET', body, status = 200) {
    const response = await request(path, method, body)
    const value = await response.json()
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(value)}`)
    return value
  }
  async function send(id, text, images) {
    const response = await request(`/chat/${id}/send`, 'POST', { text, images })
    assert.equal(response.status, 200)
    return (await response.text()).trim().split('\n').map(line => JSON.parse(line))
  }
  async function nativeThread(id) {
    return JSON.parse(await readFile(nativeHistory, 'utf8')).find(thread => thread.id === id)
  }
  async function lastInput(id) {
    return (await nativeThread(id)).turns.at(-1).items[0].content
  }
  const markdownFiles = async (directory = cwd) => (await readdir(directory)).filter(name => name.endsWith('.md')).sort()

  await startServer()
  const { workspace } = await json('/workspaces', 'POST', { path: project }, 201)
  scope = '/workspaces/' + workspace.id
  const board = await json('/board')
  const parent = board.nodes.find(node => node.path === 'Маршруты')
  assert.ok(parent)
  const source = await json('/nodes/import', 'POST', {
    kind: 'markdown', parentId: parent.id, name: 'Карта.md', data: Buffer.from('# Мост').toString('base64'),
  }, 201)
  const chat = await json('/nodes', 'POST', { kind: 'chat', parentId: parent.id }, 201)
  assert.equal(chat.path, undefined)
  assert.deepEqual(await markdownFiles(), ['Карта.md'])
  await json('/edges', 'PUT', { edges: [{ id: 'context', source: source.id, target: chat.id }] })
  const refused = await send(chat.id, refusedText)
  assert.equal(refused.at(-1).type, 'error')
  assert.ok(!refused.some(event => event.type === 'node'), 'Only an accepted native turn may clear the client draft')
  assert.deepEqual(await markdownFiles(), ['Карта.md'])
  const events = await send(chat.id, userText, [{ name: 'План.png', data: png }])
  assert.ok(events.some(event => event.type === 'node'))
  assert.equal(events.at(-1).type, 'done')
  const { node: completed } = events.at(-1)
  assert.equal(completed.title, nativeTitle)
  assert.deepEqual(completed.messages.map(message => message.text), [userText, reply])
  const [attachment] = completed.messages[0].images
  assert.equal(attachment.name, 'План.png')
  assert.deepEqual(await markdownFiles(), ['Карта.md'])
  const native = await nativeThread(completed.threadId)
  assert.equal(native.name, nativeTitle)
  assert.equal(native.turns.length, 1, 'The failed native turn must not enter the chat history')
  assert.match(native.turns[0].items[0].content[0].text, /Connected canvas sources.*\n.*# Мост/u)
  const savedCard = JSON.parse(await readFile(join(project, stateFileName), 'utf8')).nodes.find(node => node.id === chat.id)
  assert.equal(savedCard.threadId, completed.threadId)
  assert.ok(!savedCard.messages?.length, 'Canvas data must not duplicate native conversation text')

  await stopServer()
  await startServer()
  const restored = (await json('/board')).nodes.find(node => node.id === chat.id)
  assert.equal(restored.parentId, parent.id, 'A chat without a transcript still belongs to its folder')
  assert.equal(restored.deferredHistory, true)
  assert.deepEqual(restored.messages ?? [], [])
  const loaded = await json(`/chat/${chat.id}/history`, 'POST', {})
  assert.equal(loaded.title, nativeTitle)
  assert.deepEqual(loaded.messages.map(message => message.text), [userText, reply])
  assert.deepEqual(loaded.messages[0].images, [attachment])
  const image = await request(`/chat/${chat.id}/image?` + new URLSearchParams({ path: attachment.path }))
  assert.equal(image.status, 200)
  assert.equal(Buffer.from(await image.arrayBuffer()).toString('base64'), png)
  const imported = (await json('/project/chats')).nodes.find(node => node.threadId === 'native-import')
  assert.equal(imported.deferredHistory, true)
  const importedHistory = await json(`/chat/${imported.id}/history`, 'POST', {})
  assert.deepEqual(importedHistory.messages.map(message => message.text), ['Что уже обсуждали?', 'Дорогу к мосту.'])
  assert.equal(importedHistory.path, undefined)
  assert.deepEqual(await markdownFiles(), ['Карта.md'])

  // The old JSON block in the native transcript is enough to recognize context
  // that was already sent before the deduplication feature was installed.
  const legacyLink = await json('/nodes', 'POST', legacySource, 201)
  await json('/edges', 'PUT', { edges: [...(await json('/board')).edges, {
    id: 'legacy-context', source: legacyLink.id, target: legacy.id,
  }] })
  const oldPrompt = 'Новый вопрос в старом чате.'
  const continuedLegacy = await send(legacy.id, oldPrompt)
  assert.equal(continuedLegacy.at(-1).type, 'done')
  assert.deepEqual(await lastInput(legacy.threadId), [{ type: 'text', text: oldPrompt }])
  assert.equal(await readFile(join(project, legacy.path), 'utf8'), legacyText)
  assert.deepEqual(await markdownFiles(project), ['История.md'])

  const { path } = await json(`/chat/${chat.id}/export`, 'POST', {}, 201)
  assert.match(path, /^Маршруты\/[^/]+\.md$/u)
  const exportedText = await readFile(join(project, path), 'utf8')
  assert.ok(exportedText.includes(userText) && exportedText.includes(reply))
  assert.ok(exportedText.includes('![План.png](' + attachment.path + ')'))
  assert.doesNotMatch(exportedText, /Connected canvas sources|Неотправленный черновик/u)
  const followup = 'Уточни маршрут.'
  const followed = await send(chat.id, followup, [{ name: 'Уточнение.png', data: png }])
  assert.equal(followed.at(-1).type, 'done')
  const unchanged = await lastInput(completed.threadId)
  assert.deepEqual(unchanged[0], { type: 'text', text: followup })
  assert.equal(unchanged.length, 2, 'The same context is skipped after restarting Orbiwise')
  assert.equal(unchanged[1].type, 'localImage', 'The user’s new attachment is still passed to Codex')
  const lastUser = followed.at(-1).node.messages.filter(message => message.role === 'user').at(-1)
  assert.equal(lastUser.images[0].name, 'Уточнение.png')
  assert.equal(await readFile(join(project, path), 'utf8'), exportedText, 'An explicit export is a snapshot')
  assert.equal((await markdownFiles()).length, 2)

  const { markdown, version } = await json(`/markdown/${source.id}`)
  await json(`/markdown/${source.id}`, 'PUT', { markdown: markdown.replace('# Мост', '# Переправа'), version })
  const beforeRefusal = (await nativeThread(completed.threadId)).turns.length
  assert.equal((await send(chat.id, refusedText)).at(-1).type, 'error')
  assert.equal((await nativeThread(completed.threadId)).turns.length, beforeRefusal)
  const updatedPrompt = 'Проверь изменение в карте.'
  assert.equal((await send(chat.id, updatedPrompt)).at(-1).type, 'done')
  const refreshed = await lastInput(completed.threadId)
  assert.ok(refreshed[0].text.startsWith(contextPrefix), 'A rejected turn does not consume updated context')
  assert.match(JSON.parse(refreshed[0].text.slice(contextPrefix.length)).sources[0].text, /^# Переправа/u)
  assert.deepEqual(refreshed[1], { type: 'text', text: updatedPrompt })
  const nextPrompt = 'Продолжай по обновлённой карте.'
  assert.equal((await send(chat.id, nextPrompt)).at(-1).type, 'done')
  assert.deepEqual(await lastInput(completed.threadId), [{ type: 'text', text: nextPrompt }])

  // Inspect the native input, since the visible transcript hides all context blocks.
  async function sendWithSources(prompt, count) {
    assert.equal((await send(chat.id, prompt)).at(-1).type, 'done')
    const input = await lastInput(completed.threadId)
    assert.ok(input[0].text.startsWith(contextPrefix))
    assert.equal(JSON.parse(input[0].text.slice(contextPrefix.length)).sources.length, count)
    assert.deepEqual(input.slice(1), [{ type: 'text', text: prompt }])
    return input[0].text
  }
  const schedule = await json('/nodes/import', 'POST', {
    kind: 'markdown', parentId: parent.id, name: 'Расписание.md', data: Buffer.from('Паром в 09:00').toString('base64'),
  }, 201)
  const both = [...(await json('/board')).edges, { id: 'schedule', source: schedule.id, target: chat.id }]
  await json('/edges', 'PUT', { edges: both })
  const added = await sendWithSources('Учти расписание.', 2)
  assert.match(added, /Паром в 09:00/u)
  assert.doesNotMatch(added, /# Переправа/u)

  await stopServer()
  await startServer()
  const resumedPrompt = 'Проверь весь маршрут.'
  const resumed = await send(chat.id, resumedPrompt)
  assert.equal(resumed.at(-1).type, 'done')
  assert.ok(!resumed.at(-1).node.messages.some(message => message.text.startsWith(contextPrefix)))
  assert.deepEqual(await lastInput(completed.threadId), [{ type: 'text', text: resumedPrompt }])

  const map = await json(`/markdown/${source.id}`)
  await json(`/markdown/${source.id}`, 'PUT', {
    markdown: map.markdown.replace('# Переправа', '# Причал'), version: map.version,
  })
  const edited = await sendWithSources('Сверь новое место отправления.', 2)
  assert.match(edited, /# Причал/u)
  assert.doesNotMatch(edited, /Паром в 09:00|# Переправа/u)

  await json('/edges', 'PUT', { edges: both.filter(edge => edge.source !== source.id) })
  const removed = await sendWithSources('Оставь только расписание.', 1)
  assert.doesNotMatch(removed, /Паром в 09:00|# Причал/u)
  await json('/edges', 'PUT', { edges: both })
  const reconnected = await sendWithSources('Снова учти карту.', 2)
  assert.match(reconnected, /# Причал/u)
  assert.doesNotMatch(reconnected, /Паром в 09:00/u)

  await json('/edges', 'PUT', { edges: (await json('/board')).edges.filter(edge => edge.target !== chat.id) })
  const unlinkedPrompt = 'Теперь обсудим другое.'
  const unlinked = await send(chat.id, unlinkedPrompt)
  assert.equal(unlinked.at(-1).type, 'done')
  assert.ok(!unlinked.at(-1).node.messages.some(message => message.text.startsWith(contextPrefix)))
  const cleared = await lastInput(completed.threadId)
  assert.ok(cleared[0].text.startsWith(contextPrefix))
  assert.deepEqual(JSON.parse(cleared[0].text.slice(contextPrefix.length)).sources, [])
  assert.deepEqual(cleared[1], { type: 'text', text: unlinkedPrompt })
  const plainPrompt = 'Ещё один вопрос.'
  assert.equal((await send(chat.id, plainPrompt)).at(-1).type, 'done')
  assert.deepEqual(await lastInput(completed.threadId), [{ type: 'text', text: plainPrompt }])
})
