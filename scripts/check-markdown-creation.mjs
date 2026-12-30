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
  let saveGate
  page.on('pageerror', error => errors.push(error.message))
  page.on('filechooser', () => { pickers++ })
  await page.route('**/*', async route => {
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
    const markdown = api.match(/^\/markdown\/([\w-]+)$/)
    if (markdown && req.method() === 'GET') return send(board.getMarkdown(markdown[1]))
    if (markdown && req.method() === 'PUT') {
      await saveGate
      return send(board.saveMarkdown(markdown[1], req.postDataJSON()))
    }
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

  const note = created[0]
  const card = page.locator(`.react-flow__node-markdown[data-id="${note.id}"]`)
  const inline = card.locator('.canvas-markdown-editor .md-editor')
  const inlineText = inline.getByLabel('Текст Markdown')
  const notePath = join(root, note.path)
  const noteTab = page.getByRole('tab', { name: note.title })
  const canvasTab = page.getByRole('tab', { name: 'Проверка', exact: true })
  const viewportTransform = () => page.locator('.react-flow__viewport').evaluate(element => getComputedStyle(element).transform)
  const bounds = await card.boundingBox()
  assert.ok(bounds, 'The Markdown card must be visible')
  const camera = await viewportTransform()
  async function checkInlineGeometry() {
    const cardBounds = await card.boundingBox()
    const editorBounds = await inline.boundingBox()
    assert.ok(cardBounds && editorBounds, 'The Markdown editor must be visible inside its canvas card')
    for (const axis of ['x', 'y', 'width', 'height']) {
      assert.ok(Math.abs(cardBounds[axis] - bounds[axis]) <= 1, `Editing Markdown must preserve the card's ${axis}`)
    }
    assert.ok(editorBounds.x >= cardBounds.x - 1 && editorBounds.y >= cardBounds.y - 1 &&
      editorBounds.x + editorBounds.width <= cardBounds.x + cardBounds.width + 1 &&
      editorBounds.y + editorBounds.height <= cardBounds.y + cardBounds.height + 1,
      'The Markdown editor must fit in the original card')
    assert.equal(await viewportTransform(), camera, 'Editing Markdown must preserve the canvas camera')
    const persisted = board.getNode(note.id)
    for (const axis of ['x', 'y', 'width', 'height']) assert.equal(persisted[axis], note[axis])
  }

  await card.getByRole('button', { name: 'Редактировать Markdown на канвасе', exact: true }).click()
  await inlineText.waitFor()
  assert.equal(await page.locator('.canvas-markdown-editor .md-editor').count(), 1)
  assert.equal(await canvasTab.getAttribute('aria-selected'), 'true')
  assert.equal(await noteTab.count(), 0)
  await checkInlineGeometry()
  const savedText = 'Запись с канваса'
  const [saved] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'PUT' &&
      new URL(response.url()).pathname === `/api/workspaces/test/markdown/${note.id}`),
    (async () => {
      await inlineText.click()
      await page.keyboard.insertText(savedText + 'X')
      await inlineText.press('Backspace')
    })(),
  ])
  assert.ok(saved.ok())
  await inline.locator('.md-editor-file-status[data-dirty=false]').waitFor()
  assert.equal(await readFile(notePath, 'utf8'), savedText, 'Typing and deleting inside the card must autosave the .md file')
  assert.equal(await page.getByRole('dialog', { name: 'Удалить файл?' }).count(), 0)
  await checkInlineGeometry()
  await card.getByRole('button', { name: 'Свернуть редактор' }).waitFor()
  await inlineText.press('Escape')
  await inline.waitFor({ state: 'detached' })
  await card.getByText(savedText, { exact: true }).waitFor()

  await card.locator('[data-canvas-title]').dblclick()
  await inlineText.getByText(savedText, { exact: true }).waitFor()
  await checkInlineGeometry()
  const newLine = 'Черновик для вкладки'
  const gate = Promise.withResolvers()
  saveGate = gate.promise
  const tabEditor = page.getByRole('tabpanel', { name: note.title }).locator('.md-editor')
  const tabText = tabEditor.getByLabel('Текст Markdown')
  try {
    await inlineText.press('End')
    await inlineText.press('Enter')
    await page.keyboard.insertText(newLine)
    await inlineText.getByText(newLine, { exact: true }).waitFor()
    await card.getByRole('button', { name: 'Открыть заметку во вкладке' }).click()
    await tabText.getByText(newLine, { exact: true }).waitFor()
    assert.equal(await noteTab.getAttribute('aria-selected'), 'true')
    assert.equal(await inline.count(), 0)
    assert.equal(await readFile(notePath, 'utf8'), savedText, 'The tab must show the pending canvas draft before it reaches disk')
  } finally {
    gate.resolve()
    saveGate = undefined
  }
  await tabEditor.locator('.md-editor-file-status[data-dirty=false]').waitFor()
  assert.equal(await readFile(notePath, 'utf8'), `${savedText}\n${newLine}`)
  await canvasTab.click()
  await card.getByRole('button', { name: 'Открыть заметку', exact: true }).click()
  await tabText.getByText(newLine, { exact: true }).waitFor()
  await canvasTab.click()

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

  const compact = [
    board.create({ kind: 'markdown', title: 'Длинное название компактной заметки', x: 1650, y: 1450, width: 180, height: 140, text: 'Текст' }),
    board.create({ kind: 'markdown', title: 'Широкая и низкая заметка', x: 1890, y: 1450, width: 438, height: 126, text: 'Текст' }),
  ]
  await page.addInitScript(() => localStorage.setItem('orbiwise-viewport:test', JSON.stringify({ x: -1450, y: -1270, zoom: 1 })))
  await page.reload()
  for (const { id, width, height } of compact) {
    const compactCard = page.locator(`.react-flow__node-markdown[data-id="${id}"]`)
    await compactCard.getByRole('button', { name: 'Редактировать Markdown на канвасе' }).click()
    const compactEditor = compactCard.locator('.canvas-markdown-editor .md-editor')
    await compactEditor.getByLabel('Текст Markdown').waitFor()
    const [available, lineHeight] = await compactEditor.locator('.cm-scroller').evaluate(scroller => [
      scroller.clientHeight, parseFloat(getComputedStyle(scroller.querySelector('.cm-content')).lineHeight),
    ])
    assert.ok(available >= lineHeight, `A ${width}×${height} Markdown card needs room to edit a full line (${available}px < ${lineHeight}px)`)
    await compactCard.getByRole('button', { name: 'Свернуть редактор' }).click()
  }
  assert.deepEqual(errors, [])
  console.log('Markdown creation, inline editing, draft transfer, tab editing, nested placement and import passed')
} finally {
  await browser.close()
  await rm(root, { force: true, recursive: true })
}
