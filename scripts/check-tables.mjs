// Exercise CodeMirror in a production build with an in-memory workspace.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const { chromium, webkit } = createRequire(import.meta.url)('playwright-core')
const dist = resolve(process.argv[2] ?? 'dist')
const rows = Array.from({ length: 50 }, (_, i) => [
  i + 1, '[Игра номер ' + (i + 1) + '](https://example.org/game) · ' + (470000 + i),
  i === 1 ? 'Нет данных' : i === 2 ? '' : '**Открытый** тест',
  'На странице игры объявляли тестирование. Есть [отчёт](Отчёт.md) и описание нового режима.',
  '[Объявление разработчика](https://example.org/a), 2026-03-15',
])
const source = [
  '# Все 50 игр', '', '| № | Игра / основной App ID | Результат | Что найдено и предел вывода | Источники |',
  '| ---: | --- | :---: | --- | --- |', ...rows.map(row => '| ' + row.join(' | ') + ' |'),
  '', '## Итог', '', 'Обычная строка.', '',
].join('\n')
const note = { id: 'm0', path: 'План.md', title: 'План', kind: 'markdown', x: 10, y: 15, width: 320, height: 248, parentId: null }
const target = { ...note, id: 'm1', path: 'Отчёт.md', title: 'Отчёт', x: 380 }
const board = { root: '/example', nodes: [note, target], edges: [] }
const endpoints = {
  '/api/workspaces': { workspaces: [{ id: 'default', title: 'Пример', root: board.root }] },
  '/api/board': board,
  '/api/project/chats': { chats: [], nodes: [] },
  '/api/models': { models: [] },
  '/api/markdown/links': { documents: board.nodes, edges: [] },
  '/api/markdown/m1': { markdown: '# Отчёт', version: '1', path: target.path },
}
const browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1120, height: 840 } })
  page.setDefaultTimeout(5000)
  const errors = []
  let markdown = source
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.route('**/*', route => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    if (endpoints[pathname]) return route.fulfill({ json: endpoints[pathname] })
    if (pathname === '/api/markdown/m0') {
      if (request.method() === 'PUT') markdown = request.postDataJSON().markdown
      return route.fulfill({ json: { markdown, path: note.path, version: '1' } })
    }
    if (pathname.startsWith('/api/')) {
      errors.push(pathname)
      return route.abort()
    }
    return route.fulfill({ path: dist + (pathname === '/' ? '/index.html' : pathname) })
  })
  await page.addInitScript(() => localStorage.setItem('codex-canvas-tabs', JSON.stringify({
    panes: [{ id: 'left', tabs: ['canvas', 'm0'], activeId: 'm0' }],
  })))
  await page.goto('http://127.0.0.1/?workspace=default')
  const table = page.locator('.cm-live-table').first()
  const cell = (i, j) => table.locator('.cm-table-row').nth(i).locator('.cm-table-cell').nth(j)
  const active = page.locator('.cm-table-active')
  const press = key => page.keyboard.press(key)
  const saved = () => page.waitForSelector('.md-editor-file-status[data-dirty=false]')
  await cell(3, 2).waitFor()
  await page.evaluate(() => document.fonts.ready)
  assert.equal(await table.getByRole('columnheader').count(), 5)
  assert.equal(await table.locator('.cm-table-divider').isVisible(), false)
  assert.equal(await cell(1, 1).locator('.cm-live-link').innerText(), 'Игра номер 1')
  for (const link of [cell(1, 1).locator('[data-live-href]'), cell(1, 3).locator('[data-live-note]')]) {
    assert.equal(await link.evaluate(el => getComputedStyle(el).color), 'rgb(120, 180, 255)')
    assert.match(await link.getAttribute('title'), /Ctrl\/⌘/)
  }
  assert.equal(await cell(1, 2).locator('.cm-live-bold').innerText(), 'Открытый')
  assert.equal(await cell(1, 2).evaluate(el => getComputedStyle(el).textAlign), 'center')
  for (let j = 0; j < 5; j++) {
    const header = await cell(0, j).boundingBox()
    const body = await cell(3, j).boundingBox()
    assert.equal(body.x, header.x)
    assert.equal(body.width, header.width)
    assert.ok(body.width >= 45)
  }
  if (process.argv[3]) await page.locator('.md-editor').screenshot({ path: process.argv[3] })

  // Intercept the new tab before its first request leaves the browser.
  await page.context().route('https://example.org/**', route => route.fulfill({ body: 'OK' }))
  const external = cell(1, 1).locator('[data-live-href]')
  await external.click()
  await cell(1, 1).locator('.cm-live-syntax').first().waitFor()
  assert.equal(page.context().pages().length, 1)
  const opened = page.waitForEvent('popup')
  await external.click({ modifiers: ['ControlOrMeta'] })
  const popup = await opened
  await popup.waitForURL('https://example.org/game')
  assert.equal(await popup.evaluate(() => window.opener), null)
  await popup.close()

  await cell(3, 2).click()
  await press('Backspace')
  await press('Delete')
  await page.keyboard.type('Test | result')
  await press('Tab')
  assert.equal(await active.getAttribute('data-column'), '3')
  await press('Shift+Tab')
  assert.equal(await active.getAttribute('data-column'), '2')
  await saved()
  const edited = source.replace('470002 |  |', '470002 | Test \\| result |')
  assert.equal(markdown, edited)
  await press('Enter')
  assert.match(await active.textContent(), /Открытый/)
  assert.equal(await cell(4, 1).locator('.cm-live-syntax').count(), 0)
  const markup = page.getByRole('button', { name: 'Разметка' })
  await markup.click()
  assert.equal(await table.count(), 0)
  assert.match(await page.locator('.cm-content').textContent(), /\| ---: \| --- \| :---: /)
  await markup.click()
  await cell(1, 0).click()
  await page.setViewportSize({ width: 485, height: 800 })
  for (let i = 0; i < 4; i++) await press('Tab')
  await page.waitForFunction(() => {
    const table = document.querySelector('.cm-live-table')
    const cell = document.querySelector('.cm-table-active')
    return table.scrollLeft > 0 && cell.dataset.column === '4' &&
      cell.getBoundingClientRect().right <= table.getBoundingClientRect().right + 1
  })
  await press('Tab')
  await page.waitForFunction(() => document.querySelector('.cm-live-table').scrollLeft === 0)
  await page.setViewportSize({ width: 1120, height: 840 })

  await page.getByRole('button', { name: 'Вставить таблицу' }).click()
  await page.keyboard.type('ID')
  await press('Enter')
  await page.keyboard.type('123')
  await press('Enter')
  await page.keyboard.type('456')
  await press('Control+z')
  assert.doesNotMatch(await active.textContent(), /456/)
  await press('Control+y')
  await press('Control+s')
  await saved()
  assert.equal(markdown, edited.replace('\n\n## Итог',
    '\n\n| ID | Столбец 2 | Столбец 3 |\n| --- | --- | --- |\n| 123 |  |  |\n| 456 |  |  |\n\n## Итог'))
  await page.reload()
  // The reader now reopens around the inserted table at the bottom. CodeMirror
  // only mounts nearby rows, so return to the header to inspect row three.
  await page.waitForFunction(() => document.querySelector('.cm-scroller')?.scrollTop > 100 &&
    document.querySelector('.cm-content')?.innerText.includes('456'))
  await page.locator('.cm-scroller').evaluate(el => { el.scrollTop = 0 })
  await page.waitForFunction(() => document.querySelector('.cm-table-row')?.innerText.includes('№'))
  await cell(3, 2).waitFor()
  assert.match(await cell(3, 2).textContent(), /Test \| result/)
  await cell(1, 3).locator('[data-live-note]').click({ modifiers: ['ControlOrMeta'] })
  await page.locator('.md-editor .cm-content').getByText('Отчёт', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('Table editing and Markdown round trip passed, ' + browser.browserType().name(), browser.version())
} finally {
  await browser.close()
}
