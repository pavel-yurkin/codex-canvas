// Exercise the built UI and local XLSX files in a disposable workspace.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium, webkit } from 'playwright-core'
import { editWorkbook, readWorkbook } from '../server/xlsx.js'
import { spreadsheetAutosaveDelay } from '../src/spreadsheets.js'

const tmp = await realpath(await mkdtemp(join(tmpdir(), 'orbiwise-sheets-')))
const errors = []
let server, browser, page
try {
  const cli = join(tmp, 'mock.mjs')
  await writeFile(cli, `#!/usr/bin/env node
import { createInterface } from 'node:readline'
for await (const line of createInterface({ input: process.stdin })) {
  const { id } = JSON.parse(line)
  if (id !== undefined) console.log(JSON.stringify({ id, result: { data: [] } }))
}
`, { mode: 0o700 })
  const fixture = join(tmp, 'Импорт.XLSX')
  server = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: '0', CODEX_HOME: tmp, CANVAS_CODEX_BIN: cli,
      CANVAS_VAULT_DIR: join(tmp, 'legacy'), CANVAS_WORKSPACES_DIR: join(tmp, 'storage') },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const [line] = await once(createInterface({ input: server.stdout }), 'line', { signal: AbortSignal.timeout(6000) })
  const base = line.match(/http:\/\/127\.0\.0\.1:\d+/u)[0]
  const response = await fetch(base + '/api/workspaces', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Канвас' }),
  })
  assert.ok(response.ok)
  const { workspace } = await response.json()
  const scope = '/api/workspaces/' + workspace.id
  const path = scope + '/spreadsheets'
  const file = node => join(workspace.root, node.path)
  browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
  async function newPage() {
    const view = await browser.newPage({ viewport: { width: 1512, height: 940 } })
    view.setDefaultTimeout(9000)
    view.on('pageerror', e => errors.push(e.message))
    view.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()) })
    return view
  }
  page = await newPage()
  // Keep the manual-save and dirty draft scenarios deterministic without delaying rendering or draft persistence.
  await page.addInitScript(delay => {
    const schedule = window.setTimeout.bind(window)
    window.setTimeout = (callback, timeout, ...args) => schedule(callback, timeout === delay ? 60 * 60 * 1000 : timeout, ...args)
  }, spreadsheetAutosaveDelay)
  const button = (parent, name) => parent.getByRole('button', { name, exact: true })
  const tableTool = button(page.locator('.canvas-foot'), 'Таблица')
  const dialog = page.locator('dialog.name-dialog')
  const title = dialog.getByLabel('Название таблицы', { exact: true })
  const tab = page.locator('.spreadsheet-tab')
  const card = page.locator('.spreadsheet-card')
  const inline = page.getByRole('region', { name: 'Редактор таблицы на канвасе' })
  const grid = tab.getByRole('grid')
  const cell = address => grid.locator('[data-cell="' + address + '"]')
  const canvasTab = page.getByRole('tab', { name: 'Канвас', exact: true })
  const canvas = () => canvasTab.click()
  async function openDialog(activate = () => tableTool.click()) {
    await activate()
    await title.waitFor()
    assert.deepEqual(await dialog.locator('button[aria-pressed]').allTextContents(), ['Новая XLSX', 'Открыть файл'])
    assert.equal(await dialog.locator('input[type="url"]').count(), 0)
  }
  const shot = async name => {
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') })
  }
  async function exchange(method, suffix, action) {
    const [result] = await Promise.all([
      page.waitForResponse(r => r.request().method() === method && new URL(r.url()).pathname === path + suffix),
      action(),
    ])
    assert.ok(result.ok(), method + ' ' + suffix + ' ' + result.status())
    await result.finished()
  }
  const cellSize = (target, dimension) => target.evaluate((element, dimension) =>
    Number.parseFloat(getComputedStyle(element)[dimension]), dimension)
  function checkSize(actual, expected, label) {
    assert.ok(Math.abs(actual - expected) <= 1, `${label}: expected ${expected}px, got ${actual}px`)
  }
  async function resizeHeader(handle, target, dimension, delta) {
    await handle.waitFor()
    const handleBounds = await handle.boundingBox()
    const cellBounds = await target.boundingBox()
    const before = await cellSize(target, dimension)
    assert.ok(handleBounds && cellBounds && before > 0)
    const distance = delta * cellBounds[dimension] / before
    const x = handleBounds.x + handleBounds.width / 2
    const y = handleBounds.y + handleBounds.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    try {
      await page.mouse.move(x + (dimension === 'width' ? distance : 0),
        y + (dimension === 'height' ? distance : 0), { steps: 4 })
    } finally { await page.mouse.up() }
    const after = await cellSize(target, dimension)
    checkSize(after, before + delta, `Dragged ${dimension}`)
    return after
  }
  const created = new Set()
  async function submit(name) {
    await exchange('POST', '', () => button(dialog, name).click())
    await dialog.waitFor({ state: 'hidden' })
    const board = await (await fetch(base + scope + '/board')).json()
    const added = board.nodes.filter(node => node.kind === 'file' && !created.has(node.id))
    assert.equal(added.length, 1)
    assert.match(added[0].path, /\.xlsx$/iu)
    created.add(added[0].id)
    return added[0]
  }

  await page.goto(base + '/?workspace=' + workspace.id)
  await tableTool.waitFor()
  assert.equal(await tableTool.getAttribute('aria-keyshortcuts'), 'T')
  const newTab = page.getByRole('dialog', { name: 'Новая вкладка', exact: true })
  await page.keyboard.press('Control+KeyT')
  await newTab.waitFor()
  assert.equal(await dialog.isVisible(), false)
  await page.keyboard.press('Escape')
  await newTab.waitFor({ state: 'hidden' })
  await openDialog(() => page.keyboard.press('KeyT'))
  await title.fill('Продажи')
  const book = await submit('Создать')
  const workbookNode = page.locator('.react-flow__node[data-id="' + book.id + '"]')
  const nodeEditor = workbookNode.locator('.canvas-sheet-editor')
  const viewportTransform = () => page.locator('.react-flow__viewport').evaluate(element => getComputedStyle(element).transform)
  await workbookNode.locator('.spreadsheet-card').waitFor()
  assert.equal(await canvasTab.getAttribute('aria-selected'), 'true')
  assert.equal(await page.getByRole('tab', { name: /Продажи/u }).count(), 0)
  assert.equal(await tab.count(), 0)
  assert.equal(await inline.count(), 0)
  const original = await readFile(file(book))
  assert.deepEqual((await readWorkbook(original)).sheets[0].cells, [])
  await button(workbookNode, 'Открыть таблицу').click()
  const columnWidth = await resizeHeader(grid.locator('.sheet-column-resize[data-col="0"]'), cell('A1'), 'width', 28)
  await cell('A1').click()
  const paste = text => page.evaluate(text => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  }, text)
  await paste('Товар\tСумма\nКофе\t40\nЧай\t25')
  assert.equal(await cell('B3').innerText(), '25')
  assert.match(await tab.locator('.sheet-stats').innerText(), /Сумма 65/u)
  await button(tab, 'Отменить правку').click()
  assert.equal(await cell('A1').innerText(), '')
  await button(tab, 'Повторить правку').click()
  assert.equal(await cell('A1').innerText(), 'Товар')
  await cell('B4').click()
  const formula = tab.getByLabel('Значение или формула')
  await formula.fill('=SUM(B2:B3)')
  await formula.press('Enter')
  await canvas()
  await page.locator('.spreadsheet-mini').getByText('Товар', { exact: true }).waitFor()
  await page.locator('.spreadsheet-caption').getByText('Есть правки').waitFor()
  await page.getByRole('tab', { name: /Продажи/u }).click()
  assert.equal(await cell('B4').innerText(), '65')
  assert.equal(await cell('B5').getAttribute('data-current'), 'true')
  assert.deepEqual(await readFile(file(book)), original, 'Switching tabs must keep unsaved edits in memory')
  await page.keyboard.press('Control+w')
  await page.locator('.toast-error').filter({ hasText: 'В таблице есть правки' }).waitFor()
  await grid.waitFor()

  await canvas()
  await workbookNode.locator('[data-sheet-preview-cell="B3"]').waitFor()
  const cardBounds = await workbookNode.boundingBox()
  const camera = await viewportTransform()
  assert.ok(cardBounds, 'The XLSX card must have a visible canvas rectangle')
  await workbookNode.locator('[data-sheet-preview-cell="B3"]').click()
  const nodeGrid = nodeEditor.getByRole('grid')
  await nodeGrid.locator('[data-cell="B3"][data-current="true"]').waitFor()
  assert.equal(await inline.count(), 1, 'Only the editor in the selected card may be open')
  assert.equal(await nodeEditor.locator('.spreadsheet-tab').count(), 1)
  assert.equal(await button(nodeEditor, 'Цвет заливки').count(), 0)
  async function checkCardGeometry() {
    const nodeBounds = await workbookNode.boundingBox()
    const editorBounds = await nodeEditor.boundingBox()
    assert.ok(nodeBounds && editorBounds, 'Both the XLSX card and its embedded editor must be visible')
    for (const axis of ['x', 'y', 'width', 'height']) {
      assert.ok(Math.abs(cardBounds[axis] - nodeBounds[axis]) <= 1, `Editing must preserve the card's ${axis}`)
    }
    assert.ok(editorBounds.x >= nodeBounds.x - 1 && editorBounds.y >= nodeBounds.y - 1 &&
      editorBounds.x + editorBounds.width <= nodeBounds.x + nodeBounds.width + 1 &&
      editorBounds.y + editorBounds.height <= nodeBounds.y + nodeBounds.height + 1,
      'The editor must stay inside the card bounds')
    assert.equal(await viewportTransform(), camera, 'Editing must preserve the canvas camera')
  }
  await checkCardGeometry()
  const inlineAddress = nodeEditor.getByLabel('Адрес ячейки или диапазон')
  await inlineAddress.fill('A1')
  await inlineAddress.press('Enter')
  await nodeGrid.locator('[data-cell="A1"][data-current="true"]').waitFor()
  const rowHeight = await resizeHeader(nodeGrid.locator('.sheet-row-resize[data-row="0"]'), cell('A1'), 'height', 16)
  checkSize(await cellSize(cell('A1'), 'width'), columnWidth, 'Column width after switching to the card')
  await checkCardGeometry()
  assert.equal(await cell('B4').innerText(), '65')
  await cell('B3').dblclick()
  const inlineCell = nodeEditor.locator('.sheet-editor')
  await inlineCell.fill('')
  await inlineCell.press('KeyT')
  assert.equal(await inlineCell.inputValue(), 't')
  assert.equal(await dialog.isVisible(), false)
  await inlineCell.fill('27')
  await inlineCell.press('Enter')
  assert.equal(await cell('B4').innerText(), '67', 'Changing a value in the card must recalculate its formula')
  await button(workbookNode, 'Отменить правку').click()
  assert.equal(await cell('B4').innerText(), '65')
  await button(workbookNode, 'Свернуть таблицу').click()
  await page.locator('.toast-error').filter({ hasText: 'В таблице есть правки' }).waitFor()
  assert.ok(await nodeEditor.isVisible())

  await inlineAddress.fill('A5')
  await inlineAddress.press('Enter')
  await nodeGrid.locator('[data-cell="A5"][data-current="true"]').waitFor()
  const pasteImage = () => page.evaluate(async () => {
    const bitmap = document.createElement('canvas')
    bitmap.width = bitmap.height = 2
    const context = bitmap.getContext('2d')
    context.fillStyle = '#55aa88'
    context.fillRect(0, 0, 2, 2)
    const png = await new Promise(resolve => bitmap.toBlob(resolve, 'image/png'))
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([png], 'cell.png', { type: 'image/png' }))
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await pasteImage()
  await cell('A5').locator('img').waitFor()
  const scrollBefore = await nodeGrid.evaluate(element => element.scrollTop)
  await nodeGrid.hover()
  await page.mouse.wheel(0, 120)
  await page.waitForFunction(before => document.querySelector('.canvas-sheet-editor .sheet-scroll').scrollTop > before, scrollBefore)
  await checkCardGeometry()
  await button(workbookNode, 'Открыть во вкладке').click()
  await inline.waitFor({ state: 'hidden' })
  await cell('A5').locator('img').waitFor()
  assert.deepEqual(await readFile(file(book)), original, 'The same unsaved image must follow the editor between views')
  await canvas()
  await button(workbookNode, 'Редактировать на канвасе').click()
  await cell('A5').locator('img').waitFor()

  // Saving on the canvas with the cell editor focused includes the final edit.
  await inlineAddress.fill('A4')
  await inlineAddress.press('Enter')
  await cell('A4').dblclick()
  await tab.locator('.sheet-editor').fill('Итого')
  await exchange('PUT', '/' + book.id, () => button(workbookNode, 'Сохранить XLSX').click())
  const saved = await readFile(file(book))
  const savedSheet = (await readWorkbook(saved)).sheets[0]
  assert.deepEqual(savedSheet.cells, [
    [0, 0, 'Товар'], [0, 1, 'Сумма'], [1, 0, 'Кофе'], [1, 1, 40],
    [2, 0, 'Чай'], [2, 1, 25], [3, 0, 'Итого'], [3, 1, '=SUM(B2:B3)', '=SUM(B2:B3)'],
  ])
  assert.equal(savedSheet.images.length, 1)
  assert.deepEqual(savedSheet.images[0].slice(0, 2), [4, 0])
  assert.match(savedSheet.images[0][2], /^data:image\/png;base64,/u)
  assert.deepEqual(savedSheet.columnWidths.map(entry => entry.slice(0, 2)), [[0, 1]])
  assert.deepEqual(savedSheet.rowHeights.map(entry => entry[0]), [0])
  checkSize(savedSheet.columnWidths[0][2], columnWidth, 'Saved XLSX column width')
  checkSize(savedSheet.rowHeights[0][1], rowHeight, 'Saved XLSX row height')
  await button(workbookNode, 'Свернуть таблицу').click()
  await inline.waitFor({ state: 'hidden' })
  await button(card, 'Открыть таблицу').click()
  await page.reload()
  checkSize(await cellSize(cell('A1'), 'width'), columnWidth, 'Reloaded column width')
  checkSize(await cellSize(cell('A1'), 'height'), rowHeight, 'Reloaded row height')
  assert.equal(await cell('A4').innerText(), 'Итого')
  await cell('A5').locator('img').waitFor()
  await cell('B4').click()
  assert.equal(await formula.inputValue(), '=SUM(B2:B3)')
  await shot('spreadsheet-xlsx')

  const updated = await editWorkbook(saved, [{ sheet: 0, row: 1, col: 1, value: '55' }])
  await writeFile(file(book), updated)
  await button(tab, 'Обновить таблицу').click()
  await cell('B2').filter({ hasText: /^55$/u }).waitFor()
  assert.equal(await cell('B4').innerText(), '80')
  await canvas()
  await card.locator('.spreadsheet-mini').getByText('55', { exact: true }).waitFor()
  await shot('spreadsheet-canvas')
  await button(card, 'Открыть таблицу').click()
  assert.equal(await cell('B2').innerText(), '55')
  await canvas()
  await openDialog()
  await button(dialog, 'Открыть файл').click()
  const upload = dialog.locator('input[type="file"]')
  assert.equal(await upload.getAttribute('accept'), '.xlsx')
  assert.equal(await dialog.locator('input[type="url"]').count(), 0)
  assert.ok(await button(dialog, 'Импортировать').isDisabled())
  await writeFile(fixture, saved)
  await upload.setInputFiles(fixture)
  const imported = await submit('Импортировать')
  assert.notEqual(imported.path, book.path)
  assert.deepEqual(await readFile(file(imported)), saved)
  assert.equal(await cell('B2').innerText(), '40')
  await cell('A5').locator('img').waitFor()
  await cell('A5').click()
  await page.keyboard.press('Delete')
  await cell('A5').locator('img').waitFor({ state: 'hidden' })
  await cell('D5').dblclick()
  await tab.locator('.sheet-editor').fill('Отложено')
  await exchange('PUT', '/' + imported.id, () => page.keyboard.press('Control+s'))
  await cell('D5').filter({ hasText: 'Отложено' }).waitFor()
  const importedSheet = (await readWorkbook(await readFile(file(imported)))).sheets[0]
  assert.deepEqual(importedSheet.cells.at(-1), [4, 3, 'Отложено'])
  assert.deepEqual(importedSheet.images ?? [], [])
  assert.deepEqual(await readFile(fixture), saved, 'Editing an imported copy must leave its source intact')
  assert.deepEqual(await readFile(file(book)), updated, 'Saving a second workbook must leave the first intact')
  await page.reload()
  assert.equal(await cell('D5').innerText(), 'Отложено')
  assert.equal(await cell('B2').innerText(), '40')

  const address = tab.locator('.sheet-address')
  const fillButton = button(tab.locator('.spreadsheet-actions'), 'Цвет заливки')
  assert.equal(await button(tab, 'Цвет заливки').count(), 1)
  async function selectRange(value) {
    await address.fill(value)
    await address.press('Enter')
  }
  async function jump(value) {
    await selectRange(value)
    await cell(value).waitFor()
  }
  async function applyFill(choice) {
    await fillButton.click()
    await button(tab, choice).click()
  }
  const background = address => cell(address).evaluate(element => getComputedStyle(element).backgroundColor)
  const yellow = 'rgb(243, 213, 119)'
  const green = 'rgb(129, 223, 151)'
  await cell('A1').click()
  await applyFill('Жёлтый')
  assert.equal(await background('A1'), yellow)
  await cell('A1').click()
  await paste('Товар с заливкой')
  assert.equal(await cell('A1').innerText(), 'Товар с заливкой')
  assert.equal(await background('A1'), yellow, 'Typing into a colored cell must retain its fill')
  await cell('B2').click()
  await paste('42')
  await selectRange('B2:C4')
  await applyFill('Зелёный')
  const greenCells = ['B2', 'C2', 'B3', 'C3', 'B4', 'C4']
  for (const address of greenCells) assert.equal(await background(address), green)
  assert.equal(await cell('B2').innerText(), '42', 'Coloring a cell must retain its unsaved value')
  assert.equal(await cell('B4').innerText(), '67')
  assert.equal(await cell('C4').innerText(), '')
  await button(tab, 'Отменить правку').click()
  assert.notEqual(await background('C4'), green)
  assert.equal(await cell('B2').innerText(), '42')
  await button(tab, 'Повторить правку').click()
  assert.equal(await background('C4'), green)
  await exchange('PUT', '/' + imported.id, () => button(tab, 'Сохранить XLSX').click())
  const coloredSheet = (await readWorkbook(await readFile(file(imported)))).sheets[0]
  const expectedCells = importedSheet.cells.map(cell => {
    const [row, col] = cell
    if (row === 0 && col === 0) return [row, col, 'Товар с заливкой']
    if (row === 1 && col === 1) return [row, col, 42]
    return cell
  })
  assert.deepEqual(coloredSheet.cells, expectedCells)
  const greenFills = [[1, 1], [1, 2], [2, 1], [2, 2], [3, 1], [3, 2]].map(([row, col]) => [row, col, '#81DF97'])
  assert.deepEqual(coloredSheet.fills, [[0, 0, '#F3D577'], ...greenFills])
  await page.reload()
  await cell('C4').waitFor()
  assert.equal(await background('A1'), yellow)
  for (const address of greenCells) assert.equal(await background(address), green)
  await cell('A1').click()
  await applyFill('Без заливки')
  assert.notEqual(await background('A1'), yellow)
  await cell('D4').click()
  await fillButton.click()
  await tab.getByLabel('Свой цвет заливки').fill('#1d4ed8')
  await button(tab, 'Применить цвет').click()
  assert.equal(await background('D4'), 'rgb(29, 78, 216)')
  await exchange('PUT', '/' + imported.id, () => button(tab, 'Сохранить XLSX').click())
  const clearedSheet = (await readWorkbook(await readFile(file(imported)))).sheets[0]
  assert.deepEqual(clearedSheet.cells, expectedCells)
  assert.deepEqual(clearedSheet.fills, [...greenFills, [3, 3, '#1D4ED8']])

  // A sparse edit at Excel's far corner must not generate a million DOM rows.
  await jump('XFD1048576')
  await paste('Конец')
  await jump('A1')
  await grid.locator('[role="columnheader"][data-col="1"]').click()
  assert.equal(await address.inputValue(), 'B1:B1048576')
  assert.equal(await grid.evaluate(element => element.scrollTop), 0)
  assert.ok(await grid.getByRole('gridcell').count() < 1000)
  await button(tab, 'Отменить правку').click()
  await cell('A1').click()

  // Keep the latest edits on an immediate reload after a large paste.
  await paste('1\t2\t3\t4\t5\n'.repeat(1000))
  await cell('E1000').dblclick()
  await tab.locator('.sheet-editor').fill('Изменено')
  await page.keyboard.press('Enter')
  await page.keyboard.press('F2')
  await tab.locator('.sheet-warning').filter({ hasText: '5000' }).waitFor()
  await page.reload()
  await jump('E1000')
  assert.equal(await cell('E1000').innerText(), 'Изменено')
  await button(tab, 'Отменить правку').click()
  await jump('D5')
  assert.equal(await cell('D5').innerText(), 'Отложено')

  // Use a clean browser context with the real autosave delay and its own workbook.
  await page.close()
  page = await newPage()
  const creation = await fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Автосохранение', x: 780, y: 460 }),
  })
  assert.ok(creation.ok)
  const automatic = await creation.json()
  const automaticPath = file(automatic)
  const saveURL = base + path + '/' + automatic.id
  const automaticTab = page.locator('.spreadsheet-tab')
  const automaticCell = address => automaticTab.getByRole('grid').locator(`[data-cell="${address}"]`)
  const automaticEditor = automaticTab.locator('.sheet-editor')
  const automaticStatus = automaticTab.locator('.spreadsheet-hint')
  async function automaticSave(action, pending = false) {
    await exchange('PUT', '/' + automatic.id, async () => {
      await action()
      if (pending) await automaticStatus.filter({ hasText: 'Автосохранение…' }).waitFor()
    })
    await automaticStatus.filter({ hasText: 'Сохранено' }).waitFor()
    return readFile(automaticPath)
  }
  await page.goto(base + '/?workspace=' + workspace.id)
  const automaticCard = page.locator(`.react-flow__node[data-id="${automatic.id}"]`)
  await button(automaticCard, 'Открыть таблицу').click()
  const emptyBytes = await readFile(automaticPath)
  await automaticCell('A1').dblclick()
  await automaticEditor.fill('17')
  await page.waitForTimeout(spreadsheetAutosaveDelay + 100)
  assert.deepEqual(await readFile(automaticPath), emptyBytes, 'Typing must leave the workbook unchanged until the cell edit is committed')
  const typedBytes = await automaticSave(() => automaticEditor.press('Enter'), true)
  assert.deepEqual((await readWorkbook(typedBytes)).sheets[0].cells, [[0, 0, 17]])

  const isAutoWrite = request => request.url() === saveURL && request.method() === 'PUT'
  const releaseWrite = Promise.withResolvers()
  let held = false
  await page.route(saveURL, async route => {
    if (held || !isAutoWrite(route.request())) return route.continue()
    held = true
    const response = await route.fetch()
    await releaseWrite.promise
    return route.fulfill({ response })
  })
  try {
    const [firstRequest] = await Promise.all([
      page.waitForRequest(isAutoWrite),
      (async () => {
        await automaticCell('A2').click()
        await paste('4\t5')
      })(),
    ])
    await automaticStatus.filter({ hasText: 'Автосохранение…' }).waitFor()
    await automaticCell('A3').click()
    const automaticFormula = automaticTab.getByLabel('Значение или формула')
    await automaticFormula.fill('=SUM(A1:B2)')
    await automaticFormula.press('Enter')
    const nextWrite = page.waitForResponse(r => isAutoWrite(r.request()) &&
      r.request().postDataJSON().changes?.some(change => change.value === '=SUM(A1:B2)'))
    releaseWrite.resolve()
    const nextResponse = await nextWrite
    assert.ok(nextResponse.ok())
    const firstResponse = await firstRequest.response()
    assert.ok(firstResponse.ok())
    const firstSaved = await firstResponse.json()
    assert.equal(nextResponse.request().postDataJSON().version, firstSaved.version, 'Queued edits must use the version returned by the first save')
    await automaticStatus.filter({ hasText: 'Сохранено' }).waitFor()
  } finally {
    releaseWrite.resolve()
    await page.unroute(saveURL)
  }
  const formulaBytes = await readFile(automaticPath)
  const automaticValues = [[0, 0, 17], [1, 0, 4], [1, 1, 5], [2, 0, '=SUM(A1:B2)', '=SUM(A1:B2)']]
  assert.deepEqual((await readWorkbook(formulaBytes)).sheets[0].cells, automaticValues)
  await automaticCell('A4').click()
  const imageBytes = await automaticSave(pasteImage)
  const automaticImage = (await readWorkbook(imageBytes)).sheets[0].images
  assert.equal(automaticImage.length, 1)
  assert.deepEqual(automaticImage[0].slice(0, 2), [3, 0])
  const fillBytes = await automaticSave(async () => {
    await automaticCell('A1').click()
    await button(automaticTab.locator('.spreadsheet-actions'), 'Цвет заливки').click()
    await button(automaticTab, 'Жёлтый').click()
  })
  assert.deepEqual((await readWorkbook(fillBytes)).sheets[0].fills, [[0, 0, '#F3D577']])
  assert.deepEqual(await automaticSave(() => button(automaticTab, 'Отменить правку').click()), imageBytes)
  assert.deepEqual(await automaticSave(() => button(automaticTab, 'Повторить правку').click()), fillBytes)
  await page.reload()
  await automaticCell('A4').locator('img').waitFor()
  assert.equal(await automaticCell('A1').innerText(), '17')
  assert.equal(await automaticCell('B2').innerText(), '5')
  assert.equal(await automaticCell('A3').innerText(), '26')
  assert.equal(await automaticCell('A1').evaluate(element => getComputedStyle(element).backgroundColor), yellow)

  await automaticCell('C1').dblclick()
  await automaticEditor.fill('Отменённая правка')
  await button(automaticTab, 'Обновить таблицу').click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(spreadsheetAutosaveDelay + 100)
  assert.deepEqual(await readFile(automaticPath), fillBytes, 'Pending confirmation must pause autosave')
  await button(page.getByRole('dialog'), 'Сбросить и обновить').click()
  await automaticStatus.filter({ hasText: 'Сохранено' }).waitFor()
  assert.equal(await automaticCell('C1').innerText(), '')

  const externalBytes = await editWorkbook(fillBytes, [{ sheet: 0, row: 0, col: 0, value: 'Внешняя правка' }])
  await page.route(saveURL, async route => {
    if (isAutoWrite(route.request())) await writeFile(automaticPath, externalBytes)
    await route.continue()
  })
  const [conflict] = await Promise.all([
    page.waitForResponse(r => isAutoWrite(r.request())),
    (async () => {
      await automaticCell('B1').click()
      await paste('Черновик')
    })(),
  ])
  assert.equal(conflict.status(), 409)
  await page.unroute(saveURL)
  await automaticTab.getByRole('alert').filter({ hasText: 'Таблица изменилась' }).waitFor()
  await page.waitForTimeout(spreadsheetAutosaveDelay + 100)
  assert.equal(await automaticCell('B1').innerText(), 'Черновик')
  assert.deepEqual(await readFile(automaticPath), externalBytes, 'Autosave must preserve the newer file after a conflict')
  const conflictLog = errors.indexOf('409 ' + saveURL)
  assert.notEqual(conflictLog, -1)
  errors.splice(conflictLog, 1)

  // Exercise the styles returned by the XLSX reader in all three views.
  await page.close()
  page = await newPage()
  const formattedBook = {
    version: 'formatted',
    sheets: [{
      name: 'Оформление', rows: 2, cols: 3,
      cells: [[0, 0, 'Заголовок в несколько строк'], [1, 0, 'Длинное название для двух соседних колонок'], [1, 2, 'Соседняя ячейка']],
      fills: [[0, 0, '#D8EFED']], rowHeights: [[0, 64], [1, 32]],
      showGridLines: false,
      cellFormats: {
        1: { color: '#125B68', bold: true, italic: true, fontSize: 18, horizontal: 'center', vertical: 'center', wrap: true },
        2: { color: '#125B68', horizontal: 'left', bottomBorder: '#A9C3CE' },
      },
      formatCells: [[0, 0, 1], [1, 0, 2]],
    }],
  }
  await page.route(url => url.pathname === path + '/' + automatic.id, route => route.fulfill({ json: formattedBook }))
  const styling = (target, properties) => target.evaluate((element, properties) => {
    const style = getComputedStyle(element)
    return properties.map(property => style[property])
  }, properties)
  const paper = 'rgb(255, 255, 255)'
  const blue = 'rgb(18, 91, 104)'
  const teal = 'rgb(216, 239, 237)'
  await page.goto(base + '/?workspace=' + workspace.id)
  const styledCard = page.locator(`.react-flow__node[data-id="${automatic.id}"]`)
  const styledPreview = styledCard.locator('.spreadsheet-mini')
  await styledPreview.waitFor()
  assert.equal(await styledPreview.getAttribute('data-gridlines'), 'false')
  assert.deepEqual(await styling(styledPreview.locator('[data-sheet-preview-cell="A1"]'),
    ['color', 'backgroundColor', 'fontWeight', 'fontStyle']), [blue, teal, '700', 'italic'])

  async function checkGridFormatting(styledGrid) {
    await styledGrid.waitFor()
    assert.equal(await styledGrid.evaluate(element => element.closest('.sheet-grid')?.dataset.gridlines), 'false')
    assert.deepEqual(await styling(styledGrid, ['backgroundColor']), [paper])
    const header = styledGrid.locator('[data-cell="A1"]')
    const content = header.locator('.sheet-cell-content')
    assert.deepEqual(await styling(header, ['backgroundColor', 'alignItems']), [teal, 'center'])
    assert.deepEqual(await styling(content, ['color', 'fontSize', 'fontWeight', 'fontStyle', 'textAlign', 'whiteSpace']),
      [blue, '18px', '700', 'italic', 'center', 'pre-wrap'])
    assert.ok(await content.evaluate(element => {
      const text = document.createRange()
      text.selectNodeContents(element)
      return text.getClientRects().length > 1
    }), 'Wrapped workbook text should occupy multiple lines')
    const divider = styledGrid.locator('[data-cell="A2"]')
    assert.deepEqual(await styling(divider, ['borderBottomStyle', 'borderBottomColor']), ['solid', 'rgb(169, 195, 206)'])
    assert.ok(await divider.evaluate(element => {
      const labelRight = element.querySelector('.sheet-cell-content').getBoundingClientRect().right
      const nextValueLeft = element.parentElement.querySelector('[data-cell="C2"]').getBoundingClientRect().left
      return labelRight > element.getBoundingClientRect().right && labelRight <= nextValueLeft
    }), 'A title should extend into a blank cell and stop before the next value')
    const plainCell = styledGrid.locator('[data-cell="B1"]')
    const [borderWidth, borderColor] = await styling(plainCell, ['borderBottomWidth', 'borderBottomColor'])
    assert.ok(borderWidth === '0px' || borderColor === 'rgba(0, 0, 0, 0)', 'Workbook without gridlines should show only authored borders')
  }
  await button(styledCard, 'Редактировать на канвасе').click()
  await checkGridFormatting(page.getByRole('region', { name: 'Редактор таблицы на канвасе' }).getByRole('grid'))
  await button(styledCard, 'Открыть во вкладке').click()
  await checkGridFormatting(page.locator('.spreadsheet-tab').getByRole('grid'))

  assert.deepEqual(errors, [])
  console.log('XLSX in-card and tab editing, row and column resizing, fixed card geometry, cell images, live formulas, formatting, autosave, conflicts and import passed in', browser.browserType().name())
} catch (error) {
  console.error(errors)
  if (page) console.error(await page.locator('body').innerText().catch(() => ''))
  throw error
} finally {
  await browser?.close()
  if (server?.kill()) await once(server, 'exit')
  await rm(tmp, { recursive: true, force: true })
}
