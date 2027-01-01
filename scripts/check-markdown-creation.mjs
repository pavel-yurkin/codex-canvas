// Use the built client and a temporary board, with every request intercepted.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, posix, resolve } from 'node:path'
import { createBoard } from '../server/board.js'
import { parseCanvasImport } from '../server/canvas-items.js'
import { collectMarkdownLinks } from '../server/markdown-links.js'
import { fitCanvas, readZoom } from './browser-viewport.mjs'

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
  let saveError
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
    if (api === '/markdown/links') return send(await collectMarkdownLinks(board, []))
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
      if (saveError) return route.fulfill({ status: 409, json: { message: saveError } })
      return send(board.saveMarkdown(markdown[1], req.postDataJSON()))
    }
    if (api.startsWith('/nodes/') && req.method() === 'PATCH') return send(board.update(api.split('/').pop(), req.postDataJSON()))
    if (pathname.startsWith('/api/')) {
      errors.push(req.method() + ' ' + pathname)
      return route.abort()
    }
    return route.fulfill({ path: dist + (pathname === '/' ? '/index.html' : pathname) })
  })
  const toolbar = page.getByRole('navigation', { name: 'Инструменты канваса' })
  const tool = toolbar.getByRole('button', { name: 'Markdown', exact: true })
  const sticky = toolbar.getByRole('button', { name: 'Стикер', exact: true })
  const cards = page.locator('.react-flow__node-markdown')
  const newNote = page.getByRole('dialog', { name: 'Новая заметка', exact: true })
  const nameInput = newNote.getByLabel('Имя файла', { exact: true })
  async function startPlacement(x, y, key) {
    if (key) await page.keyboard.press(key)
    else await tool.click()
    assert.equal(await tool.getAttribute('aria-pressed'), 'true')
    await page.mouse.click(x, y)
    await newNote.waitFor()
  }
  async function place(x, y, filename, { key, name, suggestion = 'Новая заметка' } = {}) {
    const index = created.length
    await startPlacement(x, y, key)
    assert.equal(await nameInput.inputValue(), suggestion)
    await page.waitForFunction(() => {
      const input = document.activeElement
      return input?.id === 'item-name' && input.selectionStart === 0 && input.selectionEnd === input.value.length
    })
    assert.equal(created.length, index)
    assert.equal(await cards.count(), index)
    await assert.rejects(readFile(join(root, filename)), { code: 'ENOENT' })
    if (name) await nameInput.fill(name)
    if (key) await nameInput.press('Enter')
    else await newNote.getByRole('button', { name: 'Создать', exact: true }).click()
    await newNote.waitFor({ state: 'hidden' })
    const card = page.locator(`.react-flow__node-markdown[data-id="${created[index].id}"]`)
    await card.and(page.locator('.react-flow__node.selected')).waitFor()
    await card.getByText('Пустая заметка').waitFor()
    const box = await card.boundingBox()
    assert.ok(x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height)
    assert.equal(created[index].path, filename)
    assert.equal(await readFile(join(root, filename), 'utf8'), '')
    assert.equal(await tool.getAttribute('aria-pressed'), 'false')
  }
  await page.goto('http://127.0.0.1/?workspace=test')
  await tool.waitFor()
  const toolOrder = await toolbar.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')))
  assert.deepEqual(toolOrder.slice(3, 8), ['Markdown', 'Папка', 'Доска', 'Ссылка', 'Стикер'])
  assert.equal(await tool.getAttribute('aria-keyshortcuts'), '5')
  assert.equal(await sticky.getAttribute('aria-keyshortcuts'), 'N')
  await tool.dispatchEvent('keydown', { key: 'т', code: 'KeyN', bubbles: true, cancelable: true })
  await toolbar.getByRole('button', { name: 'Стикер', exact: true, pressed: true }).waitFor()
  await page.keyboard.press('Escape')
  await toolbar.getByRole('button', { name: 'Курсор', exact: true, pressed: true }).waitFor()
  await tool.click()
  await page.keyboard.press('Escape')
  assert.equal(await tool.getAttribute('aria-pressed'), 'false')
  assert.equal(created.length, 0)

  await startPlacement(450, 240)
  await nameInput.fill('folder/note')
  await newNote.getByRole('button', { name: 'Создать', exact: true }).click()
  await newNote.getByRole('alert').getByText('Введи корректное имя файла.', { exact: true }).waitFor()
  assert.equal(created.length, 0)
  assert.equal(await cards.count(), 0)
  await nameInput.fill('Отменённая заметка')
  await page.keyboard.press('Escape')
  await newNote.waitFor({ state: 'hidden' })
  await startPlacement(450, 240, 'Digit5')
  await nameInput.fill('Отменённая заметка')
  await newNote.getByRole('button', { name: 'Отмена', exact: true }).click()
  await newNote.waitFor({ state: 'hidden' })
  assert.equal(created.length, 0)
  assert.equal(await cards.count(), 0)
  await assert.rejects(readFile(join(root, 'Отменённая заметка.md')), { code: 'ENOENT' })

  await place(450, 240, 'Новая заметка.md', { key: 'Digit5' })
  await place(810, 240, 'План работы.md', { name: 'План работы.md', suggestion: 'Новая заметка 2' })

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

  const second = page.locator('.react-flow__node-markdown[data-id="' + created[1].id + '"]')
  const secondEdit = second.getByRole('button', { name: 'Редактировать Markdown на канвасе' })
  const secondText = second.getByLabel('Текст Markdown')
  await card.locator('[data-canvas-title]').dblclick()
  await inlineText.waitFor()
  await secondEdit.click()
  await inline.waitFor({ state: 'detached' })
  await secondText.waitFor()
  const markup = second.getByRole('button', { name: 'Разметка', exact: true })
  await markup.focus()
  await markup.click()
  await markup.click()
  await secondText.click()
  await page.keyboard.insertText('Правки перед выходом')
  await page.mouse.move(350, 640)
  assert.ok(await secondText.isVisible(), 'Moving the pointer alone must not end editing')
  await page.mouse.click(350, 640)
  await secondText.waitFor({ state: 'detached' })
  await second.getByText('Правки перед выходом', { exact: true }).waitFor()
  assert.equal(await readFile(join(root, created[1].path), 'utf8'), 'Правки перед выходом')

  await secondEdit.click()
  await secondText.press('End')
  saveError = 'Файл изменён на диске'
  await page.keyboard.insertText('!')
  await tool.focus()
  await secondText.waitFor({ state: 'detached' })
  await page.getByRole('alert').filter({ hasText: saveError }).waitFor()
  assert.ok(await tool.evaluate(element => element === document.activeElement), 'Leaving the card must preserve the new focus')
  assert.equal(await readFile(join(root, created[1].path), 'utf8'), 'Правки перед выходом')
  saveError = undefined
  await secondEdit.click()
  await secondText.getByText('Правки перед выходом!', { exact: true }).waitFor()
  await second.getByRole('button', { name: 'Сохранить Markdown' }).click()
  await second.locator('.md-editor-file-status[data-dirty=false]').waitFor()
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await secondText.waitFor({ state: 'detached' })
  assert.equal(await readFile(join(root, created[1].path), 'utf8'), 'Правки перед выходом!')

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
  await card.locator('[data-canvas-title]').dblclick()
  await inlineText.waitFor()
  await noteTab.click()
  await tabText.getByText(newLine, { exact: true }).waitFor()
  await canvasTab.click()
  await inline.waitFor({ state: 'detached' })
  await card.getByRole('button', { name: 'Открыть заметку', exact: true }).click()
  await tabText.getByText(newLine, { exact: true }).waitFor()
  await canvasTab.click()

  const outer = board.create({ kind: 'frame', title: 'Планы', x: 70, y: 440, width: 920, height: 650 })
  const inner = board.create({ kind: 'frame', title: 'Задачи', parentId: outer.id, x: 55, y: 70, width: 760, height: 510 })
  await page.reload()
  const frame = page.locator('.react-flow__node[data-id="' + inner.id + '"]')
  await frame.waitFor()
  await fitCanvas(page)
  await page.waitForTimeout(300)
  assert.ok(await readZoom(page) < 1)
  const box = await frame.boundingBox()
  await place(Math.round(box.x + box.width / 4), Math.round(box.y + box.height / 3), 'Планы/Задачи/Сводка.md', { name: 'Сводка' })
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

  const heading = 'Заголовок остаётся прежним'
  const contents = `# ${heading}

<mark>Текст в исходном файле.</mark>

| Навык | Значение |
| --- | --- |
| Точность | <mark>**Высокая**</mark> |

\`<mark>пример</mark>\`
`
  const compact = [
    board.create({ kind: 'markdown', title: 'Длинное название компактной заметки', x: 1650, y: 1450, width: 180, height: 140, text: 'Текст' }),
    board.create({ kind: 'markdown', title: 'Широкая и низкая заметка', x: 1890, y: 1450, width: 438, height: 126, text: contents }),
  ]
  const [source, target] = compact
  const edge = { id: 'rename-link', source: source.id, target: target.id }
  board.setEdges([edge])
  const readSource = () => readFile(join(root, source.path), 'utf8')
  assert.ok((await readSource()).includes(`](${encodeURIComponent(target.path)})`))

  const syncedFolder = board.create({ kind: 'frame', title: 'Файлы на диске', x: 1560, y: 1620, width: 900, height: 390 })
  const syncedPath = posix.join(syncedFolder.path, 'Синхронизированная заметка.markdown')
  await writeFile(join(root, syncedPath), contents)
  const synced = board.syncFolder().nodes.find(node => node.path === syncedPath)
  assert.equal(synced.imported, true)
  board.update(synced.id, { x: 152, y: 80 })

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

  const markdownCard = item => page.locator(`.react-flow__node-markdown[data-id="${item.id}"]`)
  async function renameFile(item, filename, newPath) {
    const noteCard = markdownCard(item)
    const before = await readFile(join(root, item.path))
    await noteCard.getByRole('button', { name: 'Переименовать файл', exact: true }).click()
    const rename = page.getByRole('dialog', { name: 'Переименовать файл', exact: true })
    const fileName = rename.getByLabel('Имя файла', { exact: true })
    assert.equal(await fileName.inputValue(), posix.basename(item.path))
    await fileName.fill(filename)
    await rename.getByRole('button', { name: 'Сохранить', exact: true }).click()
    await rename.waitFor({ state: 'hidden' })
    assert.equal(board.getNode(item.id).path, newPath)
    assert.equal(board.getNode(item.id).parentId, item.parentId)
    await assert.rejects(readFile(join(root, item.path)), { code: 'ENOENT' })
    assert.deepEqual(await readFile(join(root, newPath)), before)
    const noteHeading = noteCard.locator('[data-canvas-title]')
    await noteHeading.filter({ hasText: heading }).waitFor()
    assert.ok((await noteHeading.getAttribute('title')).includes(posix.basename(newPath)))
    assert.equal(await canvasTab.getAttribute('aria-selected'), 'true')
  }

  const targetCard = markdownCard(target)
  const targetPreview = targetCard.getByRole('region', { name: 'Предпросмотр Markdown' })
  await targetPreview.locator('p > mark').first().waitFor({ state: 'attached' })
  assert.equal(await targetPreview.locator('p > mark').textContent(), 'Текст в исходном файле.')
  assert.equal(await targetPreview.locator('td mark strong').textContent(), 'Высокая')
  assert.equal(await targetPreview.locator('code').textContent(), '<mark>пример</mark>')
  await targetCard.getByRole('button', { name: 'Редактировать Markdown на канвасе' }).click()
  const targetEditor = targetCard.locator('.canvas-markdown-editor').getByLabel('Текст Markdown')
  await targetEditor.waitFor()
  assert.deepEqual(await targetEditor.locator('mark').allTextContents(), ['Текст в исходном файле.', 'Высокая'])
  assert.equal(await targetEditor.locator('.cm-live-inline-code').textContent(), '<mark>пример</mark>')
  await renameFile(target, 'Файл после переименования', 'Файл после переименования.md')
  await targetEditor.waitFor()
  await targetCard.getByRole('button', { name: 'Свернуть редактор' }).click()
  assert.deepEqual(board.get().edges, [edge])
  const sourceAfterRename = await readSource()
  assert.ok(sourceAfterRename.includes(`](${encodeURIComponent('Файл после переименования.md')})`))
  assert.ok(!sourceAfterRename.includes(`](${encodeURIComponent(target.path)})`))

  const syncedFilename = 'Синхронизация после переименования.markdown'
  const renamedSyncPath = posix.join(syncedFolder.path, syncedFilename)
  await renameFile(synced, syncedFilename, renamedSyncPath)
  const afterSync = board.syncFolder().nodes.filter(node => node.path === renamedSyncPath)
  assert.equal(afterSync.length, 1)
  assert.equal(afterSync[0].id, synced.id)
  assert.deepEqual(errors, [])
  console.log('Markdown creation, highlights, inline editing, automatic collapse, draft recovery and transfer, file rename, nested placement and import passed')
} finally {
  await browser.close()
  await rm(root, { force: true, recursive: true })
}
