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
  page = await browser.newPage({ viewport: { width: 1512, height: 940 } })
  page.setDefaultTimeout(9000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()) })
  const button = (parent, name) => parent.getByRole('button', { name, exact: true })
  const dialog = page.locator('dialog.name-dialog')
  const title = dialog.getByLabel('Название таблицы', { exact: true })
  const tab = page.locator('.spreadsheet-tab')
  const grid = tab.getByRole('grid')
  const cell = address => grid.locator('[data-cell="' + address + '"]')
  const canvas = () => page.getByRole('tab', { name: 'Канвас', exact: true }).click()
  async function openDialog() {
    await button(page.locator('.canvas-foot'), 'Таблица').click()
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
  await openDialog()
  await title.fill('Продажи')
  const book = await submit('Создать')
  const original = await readFile(file(book))
  assert.deepEqual((await readWorkbook(original)).sheets[0].cells, [])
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
  assert.equal(await cell('B4').innerText(), '=SUM(B2:B3)')
  assert.equal(await cell('B5').getAttribute('data-current'), 'true')
  assert.deepEqual(await readFile(file(book)), original, 'Switching tabs must keep unsaved edits in memory')
  await page.keyboard.press('Control+w')
  await page.locator('.toast-error').filter({ hasText: 'В таблице есть правки' }).waitFor()
  await grid.waitFor()

  // Saving with the inline editor still focused must include the final edit.
  await cell('A4').dblclick()
  await tab.locator('.sheet-editor').fill('Итого')
  await exchange('PUT', '/' + book.id, () => button(tab, 'Сохранить XLSX').click())
  const saved = await readFile(file(book))
  assert.deepEqual((await readWorkbook(saved)).sheets[0].cells, [
    [0, 0, 'Товар'], [0, 1, 'Сумма'], [1, 0, 'Кофе'], [1, 1, 40],
    [2, 0, 'Чай'], [2, 1, 25], [3, 0, 'Итого'], [3, 1, '=SUM(B2:B3)', '=SUM(B2:B3)'],
  ])
  await page.reload()
  assert.equal(await cell('A4').innerText(), 'Итого')
  await cell('B4').click()
  assert.equal(await formula.inputValue(), '=SUM(B2:B3)')
  await shot('spreadsheet-xlsx')

  const updated = await editWorkbook(saved, [{ sheet: 0, row: 1, col: 1, value: '55' }])
  await writeFile(file(book), updated)
  await button(tab, 'Обновить таблицу').click()
  await cell('B2').filter({ hasText: /^55$/u }).waitFor()
  await canvas()
  const card = page.locator('.spreadsheet-card')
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
  await cell('D5').dblclick()
  await tab.locator('.sheet-editor').fill('Отложено')
  await exchange('PUT', '/' + imported.id, () => page.keyboard.press('Control+s'))
  await cell('D5').filter({ hasText: 'Отложено' }).waitFor()
  assert.deepEqual((await readWorkbook(await readFile(file(imported)))).sheets[0].cells.at(-1), [4, 3, 'Отложено'])
  assert.deepEqual(await readFile(fixture), saved, 'Editing an imported copy must leave its source intact')
  assert.deepEqual(await readFile(file(book)), updated, 'Saving a second workbook must leave the first intact')
  await page.reload()
  assert.equal(await cell('D5').innerText(), 'Отложено')
  assert.equal(await cell('B2').innerText(), '40')

  // A sparse edit at Excel's far corner must not generate a million DOM rows.
  const address = tab.locator('.sheet-address')
  async function jump(value) {
    await address.fill(value)
    await address.press('Enter')
    await cell(value).waitFor()
  }
  await jump('XFD1048576')
  await paste('Конец')
  await jump('A1')
  await grid.locator('[data-col="1"]').click()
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
  assert.deepEqual(errors, [])
  console.log('XLSX create, paste, undo/redo, formulas, tabs, save, refresh and import passed in', browser.browserType().name())
} catch (error) {
  console.error(errors)
  if (page) console.error(await page.locator('body').innerText().catch(() => ''))
  throw error
} finally {
  await browser?.close()
  if (server?.kill()) await once(server, 'exit')
  await rm(tmp, { recursive: true, force: true })
}
