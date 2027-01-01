// Exercise chat steering and the queue through the real server and a gated Codex fixture.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium, webkit } from 'playwright-core'

const tmp = await realpath(await mkdtemp(join(tmpdir(), 'orbiwise-chat-followups-')))
const cli = join(tmp, 'mock.mjs')
const rpcLog = join(tmp, 'turns.jsonl')
const threadId = 'followup-test-thread'
const first = 'Первый запрос'
const steer = 'Уточнение к текущему ответу'
const rejectedSteer = 'Уточнение с отказом'
const firstQueued = 'Первый запрос в очереди'
const removed = 'Удаляемый запрос'
const lastQueued = 'Последний запрос в очереди'
const answer = number => 'Ответ ' + number
let server, browser, page

try {
  await writeFile(rpcLog, '')
  await writeFile(cli, `#!/usr/bin/env node
import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const send = value => console.log(JSON.stringify(value))
const threadId = ${JSON.stringify(threadId)}
let number = 0
let active
const gate = setInterval(() => {
  if (!active || !existsSync(join(process.env.CODEX_HOME, 'finish-' + active.number))) return
  const { id, number } = active
  active = undefined
  send({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed',
    items: [{ type: 'agentMessage', id: 'answer-' + number, text: 'Ответ ' + number }] } } })
}, 10)
gate.unref()

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) continue
  let result = { data: [] }
  if (method === 'thread/start' && params.ephemeral) {
    result = { thread: { id: 'permission-probe-' + id, ephemeral: true },
      approvalPolicy: 'on-request', sandbox: { type: 'readOnly', networkAccess: false } }
  } else if (method === 'thread/start' || method === 'thread/resume') {
    result = { thread: { id: threadId } }
  }
  if (method === 'thread/unsubscribe') result = { status: 'unsubscribed' }
  if (method === 'turn/start' || method === 'turn/steer') {
    const text = params.input.filter(item => item.type === 'text').map(item => item.text)
    appendFileSync(join(process.env.CODEX_HOME, 'turns.jsonl'), JSON.stringify({
      method, threadId: params.threadId, expectedTurnId: params.expectedTurnId ?? null, text,
    }) + '\\n')
    if (method === 'turn/start' && !active) {
      active = { id: 'turn-' + ++number, number }
      result = { turn: { id: active.id } }
    } else if (method === 'turn/steer' && active?.id === params.expectedTurnId && !text.includes(${JSON.stringify(rejectedSteer)})) {
      result = { turnId: active.id }
    } else {
      send({ id, error: { code: -32602, message: 'Уточнение отклонено' } })
      continue
    }
  }
  send({ id, result })
}
`, { mode: 0o700 })

  server = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: '0', CODEX_HOME: tmp, CANVAS_CODEX_BIN: cli,
      CANVAS_VAULT_DIR: join(tmp, 'legacy'), CANVAS_WORKSPACES_DIR: join(tmp, 'storage') },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const [line] = await once(createInterface({ input: server.stdout }), 'line', { signal: AbortSignal.timeout(6000) })
  const base = line.match(/http:\/\/127\.0\.0\.1:\d+/u)[0]
  async function request(path, body) {
    const response = await fetch(base + path, {
      ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(6000),
    })
    const result = await response.json()
    assert.ok(response.ok, path + ' ' + JSON.stringify(result))
    return result
  }
  const { workspace } = await request('/api/workspaces', { title: 'Канвас' })
  const scope = '/api/workspaces/' + workspace.id
  const chat = await request(scope + '/nodes', { kind: 'chat', title: 'Последующие сообщения', x: 180, y: 120, width: 520, height: 210 })
  browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
  page = await browser.newPage({ viewport: { width: 1512, height: 940 } })
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))

  const button = (parent, name) => parent.getByRole('button', { name, exact: true })
  const card = page.locator(`.react-flow__node[data-id="${chat.id}"]`)
  const tab = page.locator(`.chat-tab[data-chat-id="${chat.id}"]`)
  const editor = tab.getByRole('textbox', { name: 'Сообщение Codex', exact: true })
  const transcript = tab.getByRole('log', { name: 'Переписка', exact: true })
  const message = text => transcript.getByText(text, { exact: true })
  const queue = tab.getByRole('list', { name: 'Очередь сообщений', exact: true })
  const pending = text => queue.getByRole('listitem').filter({ hasText: text })
  const stop = button(tab, 'Остановить ответ')
  const finish = number => writeFile(join(tmp, 'finish-' + number), '')
  async function checkCalls(expected) {
    const calls = (await readFile(rpcLog, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
    assert.deepEqual(calls, expected.map(([method, text, expectedTurnId = null]) => ({
      method, threadId, expectedTurnId, text: [text],
    })))
  }
  async function submit(target, text, key = 'Enter') {
    await target.fill(text)
    await target.press(key)
  }
  async function steerChat(text) {
    await editor.fill(text)
    const action = button(tab, 'Уточнить ответ')
    await action.and(tab.locator('button:enabled')).waitFor()
    const [response] = await Promise.all([
      page.waitForResponse(item => item.request().method() === 'POST' &&
        new URL(item.url()).pathname === scope + '/chat/' + chat.id + '/steer'),
      editor.press('Enter'),
    ])
    return response
  }

  await page.goto(base + '/?workspace=' + workspace.id)
  await card.hover()
  await button(card, 'Открыть чат').click()
  await submit(card.getByRole('textbox', { name: /^Сообщение Codex/u }), first)
  await card.getByRole('log', { name: 'Переписка' }).getByText(first, { exact: true }).waitFor()
  await button(card, 'Открыть чат в отдельной вкладке').click()
  await message(first).waitFor()
  await stop.waitFor()

  assert.ok((await steerChat(steer)).ok())
  await message(steer).waitFor()
  assert.equal(await message(answer(1)).count(), 0, 'Steering must arrive before the first reply finishes')
  assert.equal(await editor.inputValue(), '')
  assert.equal((await steerChat(rejectedSteer)).status(), 409)
  await page.locator('.toast-error').waitFor()
  assert.equal(await editor.inputValue(), rejectedSteer, 'A rejected steer must preserve the composer draft')
  assert.equal(await message(rejectedSteer).count(), 0)

  for (const text of [firstQueued, removed, lastQueued]) {
    await submit(editor, text, 'Control+Enter')
    await pending(text).waitFor()
    assert.equal(await editor.inputValue(), '')
  }
  await button(pending(removed), 'Убрать из очереди').click()
  await pending(removed).waitFor({ state: 'detached' })
  assert.equal(await queue.getByRole('listitem').count(), 2)
  const originalCalls = [['turn/start', first], ['turn/steer', steer, 'turn-1'], ['turn/steer', rejectedSteer, 'turn-1']]
  await checkCalls(originalCalls)

  await finish(1)
  await message(answer(1)).waitFor()
  await message(firstQueued).waitFor()
  await pending(lastQueued).waitFor()
  assert.equal(await message(lastQueued).count(), 0)
  const nextCalls = [...originalCalls, ['turn/start', firstQueued]]
  await checkCalls(nextCalls)

  await finish(2)
  await message(answer(2)).waitFor()
  await message(lastQueued).waitFor()
  await checkCalls([...nextCalls, ['turn/start', lastQueued]])
  await finish(3)
  await message(answer(3)).waitFor()
  await stop.waitFor({ state: 'hidden' })
  await queue.waitFor({ state: 'hidden' })

  const board = await request(scope + '/board')
  const saved = board.nodes.find(node => node.id === chat.id)
  assert.deepEqual(saved.messages.map(({ role, text }) => [role, text]), [
    ['user', first], ['user', steer], ['assistant', answer(1)], ['user', firstQueued],
    ['assistant', answer(2)], ['user', lastQueued], ['assistant', answer(3)],
  ])

  const codexLink = tab.getByRole('link', { name: 'Открыть в Codex', exact: true })
  await codexLink.waitFor()
  assert.equal(await codexLink.getAttribute('href'), 'codex://threads/' + threadId)
  const opensCodex = url => url.pathname.endsWith('/open-codex')
  const handoffs = []
  await page.route(opensCodex, route => {
    handoffs.push(route.request().url())
    return route.fulfill({ json: { opened: 'codex' } })
  })
  const handoffUrl = base + scope + '/chat/' + chat.id + '/open-codex'
  async function checkHandoff(link) {
    // Keep an unhandled custom protocol link from opening the real application.
    await link.evaluate(anchor => anchor.addEventListener('click', event => event.preventDefault(), { once: true }))
    const [handoff] = await Promise.all([
      page.waitForResponse(response => opensCodex(new URL(response.url()))),
      link.click(),
    ])
    assert.equal(handoff.url(), handoffUrl)
    assert.equal(handoff.request().method(), 'POST')
    assert.equal(page.url(), base + '/?workspace=' + workspace.id)
  }
  if (process.platform === 'win32') {
    await checkHandoff(codexLink)
  }
  await button(tab, 'Показать карточку на канвасе').click()
  const collapsed = card.locator('.chat-card:not(.chat-expanded)')
  await collapsed.hover()
  const canvasCodex = collapsed.getByRole('link', { name: 'Открыть в Codex', exact: true })
  await canvasCodex.waitFor()
  assert.equal(await canvasCodex.getAttribute('href'), 'codex://threads/' + threadId)
  if (process.platform === 'win32') await checkHandoff(canvasCodex)
  await collapsed.waitFor()
  assert.equal(await card.locator('.chat-expanded').count(), 0)
  await collapsed.locator('[data-canvas-title]').dblclick()
  await card.locator('.chat-expanded').getByRole('log', { name: 'Переписка' }).waitFor()
  assert.deepEqual(handoffs, process.platform === 'win32' ? [handoffUrl, handoffUrl] : [])
  assert.deepEqual(errors, [])
  console.log('Canvas and tab chat follow-ups, FIFO queue and Codex handoff passed in', browser.browserType().name())
} catch (error) {
  if (page) console.error(await page.locator('body').innerText().catch(() => ''))
  throw error
} finally {
  await browser?.close()
  if (server?.kill()) await once(server, 'exit')
  await rm(tmp, { recursive: true, force: true, maxRetries: 5 })
}
