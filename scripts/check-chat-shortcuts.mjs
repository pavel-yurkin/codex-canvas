// Exercise the built UI, real board storage and Codex bridge in a disposable folder.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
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
  if (method === 'thread/start') {
    result = { thread: { id: params.ephemeral ? 'temporary-title-thread' : 'temporary-thread' } }
  }
  const generatingTitle = method === 'turn/start' && params.threadId === 'temporary-title-thread'
  if (method === 'turn/start') {
    if (!generatingTitle) writeFileSync(process.env.TEST_LOG, JSON.stringify(params))
    result = { turn: { id: 'temporary-turn' } }
  }
  send({ id, result })
  if (method === 'turn/start') send({ method: 'turn/completed', params: { threadId: params.threadId,
    turn: { ...result.turn, status: 'completed', items: [{ type: 'agentMessage', id: 'reply', phase: 'final_answer',
      text: generatingTitle ? JSON.stringify({title: 'Проверка данных'}) : 'Готово' }] } } })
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
  const windows = process.platform === 'win32'
  const slotNumbers = [1, 2, 3, 4]
  const shortcutModifier = windows ? 'Control+' : 'Meta+'
  const settingsModifier = windows ? 'Control+Shift+' : 'Meta+'
  const tabModifier = windows ? 'Control+Shift+' : 'Control+'
  const press = n => page.keyboard.press(shortcutModifier + 'Digit' + n)
  const selectTab = n => page.keyboard.press(tabModifier + 'Digit' + n)
  // The Windows host can deliver a virtual key without a DOM physical code.
  const pressVirtualDigit = (n, shiftKey = false) => page.evaluate(({ n, shiftKey }) => {
    const key = shiftKey ? '!@'[n - 1] : String(n)
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
      key, code: '', keyCode: 0x30 + n, ctrlKey: true, shiftKey, bubbles: true, cancelable: true,
    }))
  }, { n, shiftKey })
  const canvas = async () => {
    await selectTab(1)
    await dock.waitFor()
  }
  const composer = chat => page.locator(`[id$="-panel-${chat.id}"] .chat-tab textarea`)
  const card = chat => page.locator(`.board-flow .react-flow__node[data-id="${chat.id}"]`)
  const hint = page.locator('.placement-hint')
  const isCreate = request => request.url().endsWith(scope + '/nodes') && request.method() === 'POST'
  let posts = 0
  page.on('request', request => { if (isCreate(request)) posts++ })
  async function choose(n, byButton = false) {
    const before = posts
    if (byButton) await slot(n).click()
    else await press(n)
    await dock.waitFor()
    const title = await slot(n).locator('strong').innerText()
    await hint.filter({ hasText: title }).waitFor()
    assert.equal(await slot(n).getAttribute('aria-pressed'), 'true')
    assert.equal(posts, before, 'Choosing a shortcut must not write a file before placement')
  }
  async function place(n, options, x, y, byButton = false) {
    const before = posts
    const tabs = page.getByRole('tab')
    const count = await tabs.count()
    await choose(n, byButton)
    const pane = await page.locator('.board-flow').boundingBox()
    const [response] = await Promise.all([
      page.waitForResponse(r => isCreate(r.request())),
      page.mouse.click(pane.x + x, pane.y + y),
    ])
    const chat = await response.json()
    assert.deepEqual(chat.runDefaults, options)
    await card(chat).waitFor()
    await hint.waitFor({ state: 'hidden' })
    const box = await card(chat).boundingBox()
    assert.ok(box.x <= pane.x + x && pane.x + x <= box.x + box.width
      && box.y <= pane.y + y && pane.y + y <= box.y + box.height, 'Card must appear under the pointer')
    assert.equal(posts, before + 1)
    assert.equal(await tabs.count(), count, 'Placement must not open another tab')
    assert.equal(await page.getByRole('dialog').count(), 0)
    return chat
  }
  async function openTab(chat) {
    await card(chat).hover()
    await card(chat).getByRole('button', { name: 'Открыть чат в отдельной вкладке' }).click()
    await composer(chat).waitFor()
  }

  await page.goto(base + '/?workspace=' + workspace.id)
  await dock.waitFor()
  assert.equal(await dock.locator('button[data-chat-slot]').count(), slotNumbers.length)
  assert.equal(await page.locator('.canvas-foot').getByRole('button', { name: /Слайды|Импортировать презентацию/ }).count(), 0)
  await settings.waitFor()
  for (const n of slotNumbers) assert.equal(await slot(n).getAttribute('aria-keyshortcuts'), shortcutModifier + n)
  assert.equal(await settings.getAttribute('aria-keyshortcuts'), settingsModifier + ',')

  // Bare digits still belong to canvas tools. Physical V also works with a Russian layout.
  const tools = page.locator('.tool-dock')
  const hand = tools.getByRole('button', { name: 'Рука', exact: true })
  const markdown = tools.getByRole('button', { name: 'Markdown', exact: true })
  const cursor = tools.getByRole('button', { name: 'Курсор', exact: true, pressed: true })
  await hand.click()
  for (const n of [...slotNumbers, 5]) {
    await page.keyboard.press('Digit' + n)
    const activeTool = n < 5 ? hand : markdown
    assert.equal(await activeTool.getAttribute('aria-pressed'), 'true', 'Unexpected canvas tool on ' + n)
    assert.equal(await dock.locator('button[data-chat-slot][aria-pressed="true"]').count(), 0)
    assert.equal(await dialog.isVisible(), false)
  }
  await page.keyboard.press('KeyV')
  await cursor.waitFor()
  await hand.click()
  assert.equal(await hand.getAttribute('aria-pressed'), 'true')
  await hand.dispatchEvent('keydown', { key: 'м', code: 'KeyV', bubbles: true, cancelable: true })
  await cursor.waitFor()
  await shot('chat-shortcuts')
  if (windows) {
    for (const n of [5, 6, 7, 8, 9]) {
      await press(n)
      assert.equal(await hint.isVisible(), false, 'Ctrl+' + n + ' must not start placement')
      assert.equal(await dialog.isVisible(), false, 'Ctrl+' + n + ' must not open shortcut settings')
    }
  }
  await press(4)
  await dialog.waitFor()
  assert.equal(await action.inputValue(), 'empty')
  await dialog.locator('[data-slot-effort="3"]:enabled').waitFor()
  for (const [index, { model, effort }] of expected.entries()) {
    assert.equal(await field('action', index + 1).inputValue(), 'new')
    assert.equal(await field('model', index + 1).inputValue(), model)
    assert.equal(await field('effort', index + 1).inputValue(), effort)
  }
  await shot('chat-shortcuts-settings')
  await press(1)
  await action.selectOption('pin')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await chats(), [existing], 'An empty shortcut or modal must not create a chat')

  await choose(1, true)
  await page.keyboard.press('Escape')
  await hint.waitFor({ state: 'hidden' })
  await cursor.waitFor()
  assert.notEqual(await slot(1).getAttribute('aria-pressed'), 'true')
  assert.equal(posts, 0)

  const first = await place(1, expected[0], 80, 110)
  await openTab(first)
  await composer(first).fill('Черновик первого чата')
  await canvas()
  await selectTab(2)
  await composer(first).waitFor()
  if (windows) {
    await pressVirtualDigit(1, true)
    await dock.waitFor()
    await pressVirtualDigit(2, true)
    await composer(first).waitFor()
  }
  // The shortcut returns from an editor to the canvas without losing the draft.
  const second = await place(2, expected[1], 450, 110)
  const again = await place(2, expected[1], 815, 110, true)
  assert.notEqual(again.id, second.id)
  const third = await place(3, expected[2], 80, 290)
  await openTab(third)
  await composer(third).fill('Проверь данные')
  await page.locator('.chat-tab .editor-send').click()
  await page.locator('.chat-tab .message.assistant').waitFor()
  await page.locator('.chat-tab').getByRole('heading', { name: 'Проверка данных', exact: true }).waitFor()
  const turn = JSON.parse(await readFile(log, 'utf8'))
  assert.deepEqual({ model: turn.model, effort: turn.effort }, expected[2])

  await page.reload()
  await composer(third).waitFor()
  await canvas()
  await settings.click()
  await field('action', 1).selectOption('existing')
  await field('chat', 1).selectOption(first.id)
  await save()
  await press(1)
  assert.equal(await composer(first).inputValue(), 'Черновик первого чата')
  await page.getByRole('button', { name: 'Разделить рабочую область', exact: true }).click()
  await page.locator('.workspace-divider').waitFor()
  await canvas()
  await press(1)
  await composer(first).and(page.locator(':focus')).waitFor()
  await page.getByRole('button', { name: 'Объединить панели', exact: true }).first().click()
  await canvas()
  await slot(1).click()
  await composer(first).waitFor()
  assert.equal((await chats()).length, 5, 'Recalling a shortcut must reuse the bound chat')

  await canvas()
  for (const width of [1440, 1280, 1176, 768, 420]) {
    await page.setViewportSize({ width, height: 800 })
    const buttons = await dock.boundingBox()
    const status = await page.locator('.canvas-status').boundingBox()
    const controls = await page.locator('.canvas-controls').boundingBox()
    const items = await Promise.all([...slotNumbers.map(slot), settings].map(item => item.boundingBox()))
    for (const [index, item] of items.slice(1).entries()) {
      const previous = items[index]
      assert.ok(previous.x + previous.width <= item.x
        && previous.y < item.y + item.height && item.y < previous.y + previous.height,
      'Quick chat buttons and settings must fit in one row at width ' + width)
    }
    for (const other of [status, controls]) {
      assert.ok(buttons.y + buttons.height <= other.y || buttons.x + buttons.width <= other.x
        || other.x + other.width <= buttons.x, 'Overlapping quick chats at width ' + width)
    }
  }
  for (const n of slotNumbers) await slot(n).click({ trial: true })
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
  if (windows) {
    await press(1)
    await composer(first).waitFor()
    await pressVirtualDigit(9)
    await composer(first).waitFor()
    await pressVirtualDigit(4)
    await composer(existing).waitFor()
  }
  assert.equal((await chats()).length, 5)

  await canvas()
  await settings.click()
  await action.selectOption('new')
  await field('model').selectOption(terra)
  await field('effort').selectOption('high')
  await save()
  await page.reload()
  await dock.waitFor()
  const custom = { model: terra, effort: 'high' }
  const a = await place(4, custom, 805, 290)
  const b = await place(4, custom, 80, 480)
  assert.notEqual(a.id, b.id, 'New-chat mode must open a fresh chat every time')

  await page.keyboard.press(settingsModifier + 'Comma')
  await dialog.getByRole('button', { name: 'Сбросить', exact: true }).click()
  assert.equal(await action.inputValue(), 'empty')
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click()
  await canvas()
  await settings.click()
  assert.equal(await action.inputValue(), 'new', 'Cancelled reset must preserve settings')
  await action.selectOption('pin')
  await save()
  const bound = await place(4, custom, 450, 480)
  await page.reload()
  await dock.waitFor()
  await press(4)
  await composer(bound).waitFor()
  assert.equal((await chats()).length, 8, 'A pinned shortcut must open its original card after reload')
  await canvas()
  await settings.click()
  await action.selectOption('empty')
  await save()
  await press(4)
  assert.equal(await action.inputValue(), 'empty')
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click()
  assert.equal((await chats()).length, 8, 'Clearing a binding must keep the original chat cards')

  const { workspace: other } = await request('/workspaces', { title: 'Вторая папка' })
  await page.goto(base + '/?workspace=' + other.id)
  await dock.waitFor()
  await slot(2).click({ button: 'right' })
  await dialog.waitFor()
  assert.equal(await field('action', 2).inputValue(), 'new')
  assert.equal(await dialog.locator('select[data-slot-action]').count(), slotNumbers.length)
  assert.equal((await request('/workspaces/' + other.id + '/board')).nodes.length, 0)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  const nested = '/workspaces/' + other.id + '/nodes'
  const outer = await request(nested, { kind: 'frame', title: 'Планы', x: 100, y: 170, width: 1840, height: 1310 })
  const inner = await request(nested, { kind: 'frame', title: 'Июнь', parentId: outer.id, x: 150, y: 270, width: 960, height: 660 })
  await page.reload()
  await card(inner).waitFor()
  await page.getByRole('button', { name: 'Показать всю доску' }).click()
  await page.waitForTimeout(300)
  const zoom = page.locator('.zoom-controls span').first()
  const scale = await zoom.innerText()
  assert.ok(parseInt(scale) < 90)
  await choose(1)
  await choose(3)
  await page.keyboard.press('KeyV')
  await hint.waitFor({ state: 'hidden' })
  await choose(2)
  const frame = await card(inner).boundingBox()
  const x = Math.round(frame.x + frame.width / 3)
  const y = Math.round(frame.y + frame.height / 3)
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith(nested) && r.request().method() === 'POST'),
    page.mouse.click(x, y),
  ])
  const placed = await response.json()
  assert.equal(placed.parentId, inner.id)
  assert.equal(placed.path, undefined)
  assert.deepEqual(await readdir(join(other.root, inner.path)), [])
  assert.deepEqual(placed.runDefaults, expected[1])
  await card(placed).locator('.message-editor textarea:focus').waitFor()
  await page.waitForTimeout(250)
  const box = await card(placed).boundingBox()
  assert.equal(await zoom.innerText(), scale, 'Placing a quick chat must preserve the canvas zoom')
  assert.ok(x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height)
  const nestedBoard = await request('/workspaces/' + other.id + '/board')
  assert.equal(nestedBoard.nodes.length, 3)
  assert.equal(nestedBoard.nodes.find(node => node.id === placed.id).parentId, inner.id)
  assert.deepEqual(errors, [])
  console.log('Bare digits, physical V, shortcut placement and cancellation, CLI turn, drafts, binding and narrow dock passed in', browser.browserType().name())
} finally {
  await browser?.close()
  if (server.kill()) await once(server, 'exit')
  await rm(tmp, { recursive: true, force: true })
}
