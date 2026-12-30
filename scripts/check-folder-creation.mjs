// Intercept API calls and use the real board writer on a disposable directory.
import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createBoard } from '../server/board.js'

const { chromium, webkit } = createRequire(import.meta.url)('playwright-core')
const dist = resolve(process.argv[2] ?? 'dist')
const browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
const root = await realpath(await mkdtemp(join(tmpdir(), 'orbis-folder-menu-')))
try {
  const board = createBoard(root)
  const page = await browser.newPage({ viewport: { width: 1100, height: 750 } })
  page.setDefaultTimeout(4500)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const req = route.request()
    const { pathname } = new URL(req.url())
    const send = json => route.fulfill({ json })
    if (pathname === '/api/workspaces') return send({ workspaces: [{ id: 'test', title: 'Проверка', root }] })
    const api = pathname.replace('/api/workspaces/test/', '/')
    if (api === '/board') return send(board.get())
    if (api === '/project/chats') return send({ chats: [], nodes: [] })
    if (api === '/models') return send({ models: [] })
    if (api === '/markdown/links') return send({ documents: [], folders: [], edges: [] })
    if (api === '/nodes' && req.method() === 'POST') return send(board.create(req.postDataJSON()))
    if (api.startsWith('/nodes/') && req.method() === 'PATCH') return send(board.update(api.split('/').pop(), req.postDataJSON()))
    if (pathname.startsWith('/api/')) {
      errors.push(req.method() + ' ' + pathname)
      return route.abort()
    }
    return route.fulfill({ path: dist + (pathname === '/' ? '/index.html' : pathname) })
  })
  const panel = page.locator('#canvas-inspector')
  const menu = page.locator('.canvas-context-menu')
  const entry = name => panel.getByRole('button', { name, exact: true })
  const create = menu.getByRole('menuitem', { name: 'Создать папку', exact: true })
  const rightClick = { button: 'right' }
  async function blank() {
    const box = await panel.boundingBox()
    await page.mouse.click(box.x + 55, box.y + box.height - 18, rightClick)
    await create.waitFor()
    assert.equal(await menu.locator('button').count(), 1)
  }
  async function submit(name, parent = '') {
    const dialog = page.getByRole('dialog', { name: 'Новая папка' })
    assert.equal(await dialog.locator('p').textContent(), parent || 'Корень папки')
    await dialog.getByLabel('Название').fill(name)
    await page.keyboard.press('Enter')
    await entry(name).waitFor()
    await page.waitForFunction(title => document.activeElement?.textContent === title, name)
    assert.ok((await stat(join(root, parent, name))).isDirectory())
  }
  await page.goto('http://127.0.0.1/?workspace=test')
  await panel.getByText('Папок, заметок и чатов пока нет.').click(rightClick)
  await create.waitFor()
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  await page.keyboard.press('Shift+F10')
  await create.click()
  await page.getByRole('button', { name: 'Отмена' }).click()
  assert.equal(board.get().nodes.length, 0)
  await blank()
  if (process.argv[3]) await panel.screenshot({ path: resolve(process.argv[3]) })
  await create.click()
  await submit('Планы')
  await blank()
  await create.click()
  await submit('Задачи')
  const [first, second] = board.get().nodes
  assert.ok(first.y + first.height < second.y)
  await entry('Планы').click(rightClick)
  await menu.getByRole('menuitem', { name: 'Открыть папку' }).waitFor()
  await menu.getByRole('menuitem', { name: 'Создать подпапку' }).click()
  await submit('Январь', 'Планы')
  await entry('Свернуть папку «Планы»').click()
  await entry('Планы').click(rightClick)
  await menu.getByRole('menuitem', { name: 'Создать подпапку' }).click()
  await submit('Февраль', 'Планы')
  const grown = board.get().nodes.find(item => item.id === first.id)
  const child = board.get().nodes.find(item => item.title === 'Февраль')
  assert.ok(grown.height > first.height && grown.height >= child.y + child.height)
  await page.waitForFunction(({ id, height }) =>
    document.querySelector('.react-flow__node[data-id="' + id + '"]')?.offsetHeight === height,
  { id: grown.id, height: grown.height })
  await entry('Январь').click()
  await panel.locator('.frame-inspector').waitFor()
  await blank()
  await create.click()
  await submit('Отчёты', 'Планы/Январь')
  await page.setViewportSize({ width: 510, height: 750 })
  await page.reload()
  await panel.locator('.frame-inspector').waitFor()
  assert.equal(await panel.getAttribute('aria-label'), 'Январь')
  await page.getByRole('button', { name: 'Закрыть карточку' }).click()
  await page.locator('.canvas-navigator-toggle').click()
  await entry('Отчёты').waitFor()
  await blank()
  await create.click()
  await submit('Материалы')
  assert.deepEqual(errors, [])
  console.log('Folder creation in empty, populated and narrow trees, nested paths and cancellation passed')
} finally {
  await browser.close()
  await rm(root, { recursive: true, force: true })
}
