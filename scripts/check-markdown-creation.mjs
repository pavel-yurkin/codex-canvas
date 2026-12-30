// Use the built client and a temporary board, with every request intercepted.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createBoard } from '../server/board.js'
import { parseCanvasImport } from '../server/canvas-items.js'

const { chromium, webkit } = createRequire(import.meta.url)('playwright-core')
const dist = resolve(process.argv[2] ?? 'dist')
const browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
const root = await realpath(await mkdtemp(join(tmpdir(), 'orbis-markdown-placement-')))
try {
  const board = createBoard(root)
  const page = await browser.newPage({ viewport: { width: 1340, height: 900 } })
  page.setDefaultTimeout(4500)
  const errors = []
  const created = []
  let pickers = 0
  page.on('pageerror', error => errors.push(error.message))
  page.on('filechooser', () => { pickers++ })
  await page.route('**/*', route => {
    const req = route.request()
    const { pathname } = new URL(req.url())
    const send = json => route.fulfill({ json })
    if (pathname === '/api/workspaces') return send({ workspaces: [{ id: 'test', title: 'Проверка', root }] })
    const api = pathname.replace('/api/workspaces/test/', '/')
    if (api === '/board') return send(board.get())
    if (api === '/project/chats') return send({ chats: [], nodes: [] })
    if (api === '/markdown/links') return send({ documents: [], folders: [], edges: [] })
    if (api === '/nodes/import' && req.method() === 'POST') {
      const node = board.create(parseCanvasImport(req.postDataJSON()))
      created.push(node)
      return send(node)
    }
    const note = api.match(/^\/nodes\/([\w-]+)\/markdown$/)
    if (note) return send(board.getMarkdown(note[1]))
    if (api.startsWith('/nodes/') && req.method() === 'PATCH') return send(board.update(api.split('/').pop(), req.postDataJSON()))
    if (pathname.startsWith('/api/')) {
      errors.push(req.method() + ' ' + pathname)
      return route.abort()
    }
    return route.fulfill({ path: dist + (pathname === '/' ? '/index.html' : pathname) })
  })
  const tool = page.locator('.tool-dock [aria-label="Markdown"]')
  const cards = page.locator('.react-flow__node-markdown')
  const place = async (x, y, filename) => {
    const index = created.length
    await tool.click()
    assert.equal(await tool.getAttribute('aria-pressed'), 'true')
    await page.mouse.click(x, y)
    const card = cards.nth(index)
    await card.getByText('Пустая заметка').waitFor()
    const box = await card.boundingBox()
    assert.ok(x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height)
    assert.equal(created[index].path, filename)
    assert.equal(await readFile(join(root, filename), 'utf8'), '')
    assert.equal(await tool.getAttribute('aria-pressed'), 'false')
  }
  await page.goto('http://127.0.0.1/?workspace=test')
  await tool.click()
  await page.keyboard.press('Escape')
  assert.equal(await tool.getAttribute('aria-pressed'), 'false')
  assert.equal(created.length, 0)
  await place(450, 240, 'Новая заметка.md')
  await place(810, 240, 'Новая заметка 2.md')

  const outer = board.create({ kind: 'frame', title: 'Планы', x: 70, y: 440, width: 920, height: 650 })
  const inner = board.create({ kind: 'frame', title: 'Задачи', parentId: outer.id, x: 55, y: 70, width: 760, height: 510 })
  await page.reload()
  const frame = page.locator('.react-flow__node[data-id="' + inner.id + '"]')
  await page.getByRole('button', { name: 'Показать всю доску' }).click()
  await page.waitForTimeout(300)
  await page.waitForFunction(() => parseInt(document.querySelector('.zoom-controls span')?.textContent) < 100)
  const box = await frame.boundingBox()
  await place(Math.round(box.x + box.width / 4), Math.round(box.y + box.height / 3), 'Планы/Задачи/Новая заметка.md')
  assert.equal(created[2].parentId, inner.id)
  assert.equal(pickers, 0)

  await tool.click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Импорт…' }).click()
  await (await chooser).setFiles({ name: 'Отчёт.md', mimeType: 'text/markdown', buffer: Buffer.from('Запись') })
  await cards.nth(3).waitFor()
  assert.equal(await readFile(join(root, created[3].path), 'utf8'), 'Запись')
  const shortcut = page.waitForEvent('filechooser')
  await tool.click({ modifiers: ['Shift'] })
  await (await shortcut).setFiles([])
  assert.equal(pickers, 2)
  assert.equal(created.length, 4)
  assert.deepEqual(errors, [])
  console.log('Markdown creation, cancellation, nested placement after zoom, numbering and file import passed')
} finally {
  await browser.close()
  await rm(root, { force: true, recursive: true })
}
