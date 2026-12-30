// Exercise the built UI, real board storage and Codex bridge in a disposable folder.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium, webkit } from 'playwright-core'

const tmp = await realpath(await mkdtemp(join(tmpdir(), 'orbiwise-shortcuts-')))
const cli = join(tmp, 'mock.mjs')
const log = join(tmp, 'turn.json')
const astra = 'gpt-6.3-astra'
const sol = 'gpt-6.2-sol'
const terra = 'gpt-6.1-terra'
const expected = [
  { model: astra, effort: 'ultra' },
  { model: sol, effort: 'ultra' },
  { model: sol, effort: 'medium' },
]
const catalog = [astra, sol, terra].map(model => ({
  id: model, model, displayName: model.toUpperCase(), isDefault: model === astra,
  defaultReasoningEffort: 'low',
  supportedReasoningEfforts: ['low', 'medium', 'high', 'ultra'].map(reasoningEffort => ({ reasoningEffort })),
}))
await writeFile(cli, `#!/usr/bin/env node
import { createInterface } from 'node:readline'
import { writeFileSync } from 'node:fs'
const send = value => console.log(JSON.stringify(value))
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) continue
  let result = { data: [] }
  if (method === 'model/list') result = { data: ${JSON.stringify(catalog)} }
  if (method === 'thread/start') result = { thread: { id: 'temporary-thread' } }
  if (method === 'turn/start') {
    writeFileSync(process.env.TEST_LOG, JSON.stringify(params))
    result = { turn: { id: 'temporary-turn' } }
  }
  send({ id, result })
  if (method === 'turn/start') send({ method: 'turn/completed', params: { threadId: params.threadId,
    turn: { ...result.turn, status: 'completed', items: [{ type: 'agentMessage', id: 'reply', text: 'Готово' }] } } })
}
`, { mode: 0o700 })
const server = spawn(process.execPath, ['server/index.js'], {
  env: { ...process.env, PORT: '0', CODEX_HOME: tmp, CANVAS_CODEX_BIN: cli, TEST_LOG: log,
    CANVAS_VAULT_DIR: join(tmp, 'legacy'), CANVAS_WORKSPACES_DIR: join(tmp, 'storage') },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  const [line] = await once(createInterface({ input: server.stdout }), 'line', { signal: AbortSignal.timeout(6000) })
  const base = line.match(/http:\/\/127\.0\.0\.1:\d+/u)[0]
  const request = async (path, body) => {
    const response = await fetch(base + '/api' + path, body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const data = await response.json()
    assert.ok(response.ok, path + ' ' + JSON.stringify(data))
    return data
  }
  const { workspace } = await request('/workspaces', { title: 'Аналитика' })
  const scope = '/workspaces/' + workspace.id
  const existing = await request(scope + '/nodes', { kind: 'chat', title: 'Разбор результатов' })
  const chats = async () => (await request(scope + '/board')).nodes.filter(node => node.kind === 'chat')
  browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
  const desktop = { width: 1512, height: 940 }
  const page = await browser.newPage({ viewport: desktop })
  const errors = []
  page.setDefaultTimeout(6000)
  page.on('pageerror', error => errors.push(error.message))
  const shot = async name => {
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') })
  }
  const dock = page.locator('.chat-shortcuts')
  const slot = n => dock.locator(`[data-chat-slot="${n}"]`)
  const settings = dock.getByRole('button', { name: 'Настройки быстрых чатов', exact: true })
  const dialog = page.locator('[aria-labelledby="chat-shortcuts-title"]')
  const field = (name, n = 4) => dialog.locator(`select[data-slot-${name}="${n}"]`)
  const action = field('action')
  const save = async () => {
    await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  const press = n => page.keyboard.press('Meta+Digit' + n)
  const canvas = async () => {
    await page.keyboard.press('Control+Digit1')
    await dock.waitFor()
  }
  const composer = chat => page.locator(`[id$="-panel-${chat.id}"] .chat-tab textarea`)
  async function create(n, options) {
    const response = page.waitForResponse(r => r.url().endsWith(scope + '/nodes') && r.request().method() === 'POST')
    await press(n)
    const chat = await (await response).json()
    assert.deepEqual(chat.runDefaults, options)
    await composer(chat).waitFor()
    return chat
  }

  await page.goto(base + '/?workspace=' + workspace.id)
  await dock.waitFor()
  assert.equal(await dock.locator('button[data-chat-slot]').count(), 4)
  assert.equal(await page.locator('.canvas-foot').getByRole('button', { name: /Слайды|Импортировать презентацию/ }).count(), 0)
  await settings.waitFor()
  for (const n of [1, 2, 3, 4]) assert.equal(await slot(n).getAttribute('aria-keyshortcuts'), 'Meta+' + n)

  // Bare digits must leave the active tool alone. Physical V also works with a Russian layout.
  const tools = page.locator('.tool-dock')
  const hand = tools.getByRole('button', { name: 'Рука', exact: true })
  const cursor = tools.getByRole('button', { name: 'Курсор', exact: true, pressed: true })
  await hand.click()
  for (const n of [1, 2, 3, 4]) {
    await page.keyboard.press('Digit' + n)
    assert.equal(await hand.getAttribute('aria-pressed'), 'true', 'Unexpected tool change on ' + n)
    assert.equal(await page.locator('.placement-hint').count(), 0)
    assert.equal(await dialog.isVisible(), false)
  }
  await page.keyboard.press('KeyV')
  await cursor.waitFor()
  await hand.click()
  assert.equal(await hand.getAttribute('aria-pressed'), 'true')
  await hand.dispatchEvent('keydown', { key: 'м', code: 'KeyV', bubbles: true, cancelable: true })
  await cursor.waitFor()
  await shot('chat-shortcuts')
  await press(4)
  await dialog.waitFor()
  assert.equal(await action.inputValue(), 'empty')
  await dialog.locator('[data-slot-effort="3"]:enabled').waitFor()
  for (const [index, { model, effort }] of expected.entries()) {
    assert.equal(await field('action', index + 1).inputValue(), 'pin')
    assert.equal(await field('model', index + 1).inputValue(), model)
    assert.equal(await field('effort', index + 1).inputValue(), effort)
  }
  await shot('chat-shortcuts-settings')
  await press(1)
  await action.selectOption('pin')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await chats(), [existing], 'An empty shortcut or modal must not create a chat')

  const first = await create(1, expected[0])
  await composer(first).fill('Черновик первого чата')
  await create(2, expected[1])
  const third = await create(3, expected[2])
  await composer(third).fill('Проверь данные')
  await page.locator('.chat-tab .editor-send').click()
  await page.locator('.chat-tab .message.assistant').waitFor()
  const turn = JSON.parse(await readFile(log, 'utf8'))
  assert.deepEqual({ model: turn.model, effort: turn.effort }, expected[2])

  await page.reload()
  await composer(third).waitFor()
  await press(1)
  assert.equal(await composer(first).inputValue(), 'Черновик первого чата')
  await page.getByRole('button', { name: 'Разделить рабочую область', exact: true }).click()
  await page.locator('.workspace-divider').waitFor()
  await canvas()
  await press(1)
  await composer(first).and(page.locator(':focus')).waitFor()
  await page.getByRole('button', { name: 'Объединить панели', exact: true }).first().click()
  await canvas()
  await slot(3).click()
  await composer(third).waitFor()
  assert.equal((await chats()).length, 4, 'Recalling a shortcut must reuse the bound chat')

  await canvas()
  for (const width of [1440, 1280, 1176, 768, 420]) {
    await page.setViewportSize({ width, height: 800 })
    const buttons = await dock.boundingBox()
    const status = await page.locator('.canvas-status').boundingBox()
    const controls = await page.locator('.canvas-controls').boundingBox()
    for (const other of [status, controls]) {
      assert.ok(buttons.y + buttons.height <= other.y || buttons.x + buttons.width <= other.x
        || other.x + other.width <= buttons.x, 'Overlapping quick chats at width ' + width)
    }
  }
  for (const n of [1, 2, 3, 4]) await slot(n).click({ trial: true })
  await shot('chat-shortcuts-narrow')
  await slot(4).click()
  assert.equal(await action.inputValue(), 'empty', 'Escape discarded unsaved settings')
  await action.selectOption('existing')
  await field('chat').selectOption(existing.id)
  await shot('chat-shortcuts-settings-narrow')
  await save()
  await page.setViewportSize(desktop)
  await page.reload()
  await dock.waitFor()
  await press(4)
  await composer(existing).waitFor()
  assert.equal((await chats()).length, 4)

  await canvas()
  await settings.click()
  await action.selectOption('new')
  await field('model').selectOption(terra)
  await field('effort').selectOption('high')
  await save()
  await page.reload()
  await dock.waitFor()
  const custom = { model: terra, effort: 'high' }
  const a = await create(4, custom)
  const b = await create(4, custom)
  assert.notEqual(a.id, b.id, 'New-chat mode must open a fresh chat every time')

  await page.keyboard.press('Meta+Comma')
  await dialog.getByRole('button', { name: 'Сбросить', exact: true }).click()
  assert.equal(await action.inputValue(), 'empty')
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click()
  await canvas()
  await settings.click()
  assert.equal(await action.inputValue(), 'new', 'Cancelled reset must preserve settings')
  await action.selectOption('empty')
  await save()
  await press(4)
  assert.equal(await action.inputValue(), 'empty')
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click()
  assert.equal((await chats()).length, 6, 'Clearing a binding must keep the original chat files')

  const { workspace: other } = await request('/workspaces', { title: 'Вторая папка' })
  await page.goto(base + '/?workspace=' + other.id)
  await dock.waitFor()
  await slot(2).click({ button: 'right' })
  await dialog.waitFor()
  assert.equal(await dialog.locator('[data-slot-action="2"]').inputValue(), 'pin')
  assert.equal((await request('/workspaces/' + other.id + '/board')).nodes.length, 0)
  assert.deepEqual(errors, [])
  console.log('Bare digits, physical V, chat shortcuts, model and reasoning, CLI turn, drafts, saved bindings, new chats and narrow dock passed in', browser.browserType().name())
} finally {
  await browser?.close()
  if (server.kill()) await once(server, 'exit')
  await rm(tmp, { recursive: true, force: true })
}
