// Reuse a disposable browser profile across real process exits. All workspace
// requests are intercepted so this never queries the user's folders or Codex.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, webkit } from 'playwright-core'
import { readZoom, wheelZoom } from './browser-viewport.mjs'

const dist = resolve(process.argv[2] ?? 'dist')
const profile = await mkdtemp(join(tmpdir(), 'orbiwise-resume-'))
const engine = process.env.BROWSER === 'webkit' ? webkit : chromium
const base = 'http://127.0.0.1/'
const folders = ['alpha', 'beta'].map(id => ({ id, title: id, root: '/' + id }))
const chat = { id: 'chat', title: 'История', kind: 'chat', messages: [{ role: 'assistant', text: 'Привет!' }],
  x: 70, y: 120, width: 380, height: 240 }
const note = { id: 'note', title: 'Идеи', kind: 'markdown', path: 'Идеи.md', x: 510, y: 40, width: 340, height: 240 }
const errors = []
const boards = []
let context, page, lateChat = false
async function start(url = base) {
  await context?.close()
  context = await engine.launchPersistentContext(profile, {
    ...(engine === chromium && { channel: 'chrome' }), viewport: { width: 1540, height: 900 },
  })
  page = context.pages()[0] ?? await context.newPage()
  page.setDefaultTimeout(5000)
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
  await context.route('http://127.0.0.1/**', route => {
    const { pathname } = new URL(route.request().url())
    const send = json => route.fulfill({ json })
    if (pathname === '/api/workspaces') return send({ workspaces: folders })
    const [, id, endpoint] = pathname.match(/^\/api\/workspaces\/(alpha|beta)\/(.+)$/) ?? []
    if (endpoint === 'folders') return send({ folders: [] })
    if (endpoint === 'board') {
      boards.push(id)
      return send({ root: '/' + id, nodes: [chat, note], edges: [] })
    }
    if (endpoint === 'project/chats') return send({ chats: [], nodes: lateChat
      ? [{ ...chat, id: 'new', title: 'Новый', x: 6800 }] : [] })
    if (endpoint === 'markdown/links') return send({ documents: [], edges: [] })
    if (endpoint === 'markdown/note' || endpoint === 'nodes/note/markdown') {
      return send({ markdown: '# Идеи', path: note.path, version: 1 })
    }
    if (endpoint === 'models' || pathname === '/api/models') return send({ models: [] })
    if (!pathname.startsWith('/api/')) return route.fulfill({ path: dist + (pathname === '/' ? '/index.html' : pathname) })
    errors.push(pathname)
    return route.abort()
  })
  await page.goto(url)
}
const button = name => page.getByRole('button', { name, exact: true })
const active = title => button('Папка «' + title + '»').waitFor()
const camera = (parent = '.board-flow') => page.locator(parent + ' .react-flow__viewport')
  .evaluate(el => el.style.transform)
const verifyCamera = async (before, parent) => {
  const values = s => s.match(/-?\d+(?:\.\d+)?/g).map(Number)
  const expected = values(before)
  const now = values(await camera(parent))
  assert.equal(now.length, 3)
  assert.ok(now.every((n, i) => Math.abs(n - expected[i]) < 0.001), now + ' vs ' + expected)
}
const clock = () => page.waitForTimeout(360) // Wait past animated fit and resize durations.
const draft = () => page.locator('.chat-tab textarea')
const switchTo = async id => {
  await page.locator('.workspace-switcher-trigger').click()
  await page.locator('[data-folder="' + id + '"]').click()
  await active(id)
}
try {
  await start()
  await page.locator('.workspace-start').waitFor()
  assert.deepEqual(boards, [])
  await button('alpha').click()
  await active('alpha')
  await button('Открыть чат в отдельной вкладке').click()
  await draft().fill('Неотправленная мысль')
  await page.locator('.chat-tab input[type=file]').setInputFiles({
    name: 'test.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
  })
  await button('Убрать test.png').waitFor()
  await button('Настройки запуска').click()
  await page.getByLabel('Режим работы').selectOption('plan')
  await button('Закрыть настройки').click()
  await page.getByRole('tab', { name: 'История' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Закрепить вкладку' }).click()
  await button('Разделить рабочую область').click()
  await page.locator('.workspace-divider').press('ArrowLeft')
  const ratio = await page.locator('.workspace-divider').getAttribute('aria-valuenow')
  assert.notEqual(ratio, '50')
  await page.getByRole('tab', { name: 'alpha', exact: true }).click()
  await page.keyboard.press('KeyM')
  await page.locator('.board-flow .react-flow__minimap').waitFor()
  await wheelZoom(page, -130)
  await clock()
  const zoomed = await camera()
  await page.mouse.move(403, 162)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(273, 253, { steps: 8 })
  await page.mouse.up({ button: 'middle' })
  const before = await camera()
  assert.notEqual(zoomed, before)
  await button('Папки и карточки').click()
  await draft().focus()
  lateChat = true
  await start()
  await active('alpha')
  await page.locator('[data-id="new"]').waitFor({ state: 'attached' })
  await clock()
  assert.equal(page.url(), base + '?workspace=alpha')
  await verifyCamera(before)
  assert.equal(await page.locator('.workspace-divider').getAttribute('aria-valuenow'), ratio)
  assert.equal(await page.locator('.workspace-header[data-focused=true]').getAttribute('data-workspace-pane'), 'right')
  assert.equal(await page.locator('.board-flow .react-flow__minimap').count(), 1)
  await button('Закрыть панель папок').click()
  assert.equal(await draft().inputValue(), 'Неотправленная мысль')
  await button('Убрать test.png').click()
  await draft().fill('')
  await page.locator('.chat-tab').getByRole('button', { name: 'Настройки запуска' }).click()
  assert.equal(await page.getByLabel('Режим работы').inputValue(), 'plan')
  await button('Закрыть настройки').click()
  await page.getByRole('tab', { name: 'История' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Открепить вкладку' }).waitFor()
  await page.keyboard.press('Escape')
  lateChat = false
  await switchTo('beta')
  await button('Открыть чат').click()
  await button('Увеличить карточку').click()
  await clock()
  await wheelZoom(page, 130, '.board-flow', { x: 670, y: 170 })
  await clock()
  const beta = await camera()
  assert.notEqual(beta, before)
  await start()
  await active('beta')
  await button('Уменьшить карточку').waitFor()
  await button('Закрыть карточку').waitFor()
  await clock()
  await verifyCamera(beta)
  await button('Граф').click()
  await button('По папкам').click()
  await clock()
  assert.equal(await page.locator('.zoom-controls').count(), 0)
  await wheelZoom(page, -130, '.relationship-graph')
  await clock()
  const graph = await camera('.relationship-graph')
  await page.goto(base)
  await active('beta')
  await button('По папкам').waitFor()
  assert.equal(await button('По папкам').getAttribute('aria-pressed'), 'false')
  await clock()
  await verifyCamera(graph, '.relationship-graph')
  const graphZoom = await readZoom(page, '.relationship-graph')
  await page.keyboard.press('0')
  await clock()
  assert.ok(await readZoom(page, '.relationship-graph') < graphZoom)
  await button('Курсор').click()
  await switchTo('alpha')
  await draft().waitFor()
  assert.equal(await draft().inputValue(), '')
  assert.equal(await page.locator('.editor-attachment').count(), 0)
  await verifyCamera(before)
  await page.locator('.workspace-switcher-trigger').click()
  await button('Закрыть папку').click()
  await page.locator('.workspace-start').waitFor()
  const count = boards.length
  await page.goto(base)
  await page.locator('.workspace-start').waitFor()
  assert.equal(boards.length, count)
  await page.goto(base + '?workspace=beta&node=chat')
  await draft().waitFor()
  assert.equal(await draft().inputValue(), '')
  folders.pop()
  await page.goto(base)
  await page.locator('.workspace-start').waitFor()
  await page.getByRole('alert').waitFor()
  assert.equal(boards.length, count + 1)
  await page.goto(base)
  await page.locator('.workspace-start').waitFor()
  assert.equal(await page.getByRole('alert').count(), 0)
  assert.deepEqual(errors, [])
  console.log('Cold launch, split and pin, chat drafts, attachments, late sync, board and graph cameras, close and missing folder passed in ' + engine.name())
} catch (error) {
  console.error(page?.url(), (await page?.locator('body').innerText({timeout:1000}).catch(()=>'')).slice(0,480))
  throw error
} finally {
  await context?.close()
  await rm(profile, { recursive: true, force: true })
}
