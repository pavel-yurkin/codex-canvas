// Exercise the rendered headings on a synthetic board with no live backend.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium, webkit } from 'playwright-core'
import { readZoom, wheelZoom } from './browser-viewport.mjs'

const dist = resolve(process.argv[2] ?? 'dist')
const workspaces = [
  { id: 'titles', title: 'Проверка', root: '/example/titles' },
  { id: 'research', title: 'Доска', root: '/example/research' },
]
const nodes = [
  { id: 'frame', title: 'Планы', kind: 'frame', path: 'Планы', color: '2', depth: 0, x: 25, y: 30, width: 528, height: 465 },
  { id: 'nested', title: 'Архив', kind: 'frame', path: 'Планы/Архив', depth: 1, parentId: 'frame', x: 30, y: 95, width: 246, height: 315 },
  { id: 'sheet', title: 'Отчёт', kind: 'file', path: 'Планы/Архив/Отчёт.xlsx', parentId: 'nested', x: 18, y: 110, width: 208, height: 142 },
  { id: 'note', title: 'Файл', kind: 'markdown', path: 'Планы/Файл.md', color: '#4179cf', parentId: 'frame', x: 300, y: 110, width: 208, height: 142 },
  { id: 'chat', title: 'Диалог', kind: 'chat', color: '4', x: 590, y: 40, width: 216, height: 128 },
  { id: 'file', title: 'Данные', kind: 'file', path: 'Данные.csv', x: 855, y: 40, width: 200, height: 128 },
  { id: 'photo', title: 'Фото', kind: 'image', path: 'Фото.png', x: 590, y: 214, width: 216, height: 135 },
  { id: 'folder', title: 'Фотофонд', kind: 'folder', path: 'Фотофонд', x: 855, y: 214, width: 200, height: 135 },
  { id: 'slide', title: 'Слайды', kind: 'file', path: 'Слайды.pptx', x: 590, y: 394, width: 216, height: 130 },
  { id: 'sticky', title: 'Стикер', kind: 'sticky', x: 855, y: 394, width: 200, height: 130 },
  { id: 'workspace', title: 'Ссылка', kind: 'workspace', targetWorkspaceId: 'research', x: 590, y: 557, width: 246, height: 95 },
]
const titles = Object.fromEntries(nodes.map(({ id, title }) => [id, title]))
titles.note = 'Идеи'
titles.workspace = 'Доска'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const fixtures = {
  '/board': { root: workspaces[0].root, nodes, edges: [] },
  '/project/chats': { chats: [], nodes: [] },
  '/markdown/links': { documents: [{ ...nodes[3], heading: titles.note }], folders: [], edges: [] },
  '/nodes/note/markdown': { markdown: '# Идеи\n\nТекст заметки', path: nodes[3].path, version: 1 },
  '/models': { models: [] },
  '/spreadsheets/sheet': { sheets: [{ name: 'Лист1', rows: 1, cols: 1, cells: [[0, 0, 'Числа']] }], version: 'test' },
  '/presentations/slide': { count: 1, version: 'test' },
}
const browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1540, height: 940 } })
  const errors = []
  const colorChanges = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(5000)
  await page.addInitScript(() => {
    localStorage.setItem('orbiwise-viewport:titles', JSON.stringify({ x: 36, y: 20, zoom: 1 }))
  })
  await page.route('http://127.0.0.1/**', route => {
    const { pathname } = new URL(route.request().url())
    if (pathname === '/api/workspaces') return route.fulfill({ json: { workspaces } })
    const endpoint = pathname.replace(/^\/api\/workspaces\/titles/u, '')
    if (endpoint === '/nodes/color' && route.request().method() === 'PATCH') {
      const change = route.request().postDataJSON()
      colorChanges.push(change)
      return route.fulfill({ json: change })
    }
    if (fixtures[endpoint]) return route.fulfill({ json: fixtures[endpoint] })
    if (endpoint === '/nodes/photo/image' || endpoint === '/presentations/slide/1') {
      return route.fulfill({ contentType: 'image/png', body: png })
    }
    if (pathname.startsWith('/api/')) {
      errors.push(pathname)
      return route.abort()
    }
    return route.fulfill({ path: dist + (pathname === '/' ? '/index.html' : pathname) })
  })

  const node = id => page.locator('.board-flow .react-flow__node[data-id="' + id + '"]')
  const heading = (id, overview) => node(id).locator(overview ? '[data-canvas-overview-title]' : '[data-canvas-title]')
  const zoom = expected => page.waitForFunction(value => {
    const viewport = document.querySelector('.board-flow .react-flow__viewport')
    return viewport && Math.abs(new DOMMatrixReadOnly(getComputedStyle(viewport).transform).a - value) < 0.002
  }, expected)
  async function measure(overview = false) {
    const flow = page.locator('.board-flow[data-title-overview]')
    await flow.waitFor({ state: overview ? 'attached' : 'detached' })
    const sizes = {}
    for (const [id, title] of Object.entries(titles)) {
      const element = heading(id, overview)
      await element.waitFor()
      assert.equal((await element.textContent()).trim(), title)
      sizes[id] = await element.evaluate(el => {
        const range = document.createRange()
        range.selectNodeContents(el)
        const box = range.getBoundingClientRect()
        return { width: box.width, height: box.height, opacity: Number(getComputedStyle(el).opacity) }
      })
      assert.ok(sizes[id].width > 0 && sizes[id].height >= 10 && sizes[id].opacity > 0,
        id + ' has visible title text')
    }
    return sizes
  }
  async function compare(original, value, overview = false) {
    for (const [id, size] of Object.entries(await measure(overview))) {
      const before = original[id]
      assert.ok(Math.abs(size.height - before.height) <= 1.25,
        `${id} title height at zoom ${value}: ${before.height} → ${size.height}`)
      assert.ok(Math.abs(size.width - before.width) < 2,
        `${id} title width at zoom ${value}: ${before.width} → ${size.width}`)
    }
  }
  async function checkBadgePaint(id, colored) {
    const { badge, reference } = await node(id).evaluate((wrapper, hasColor) => {
      const paint = element => {
        const { backgroundColor, borderTopColor } = getComputedStyle(element)
        return { backgroundColor, borderTopColor }
      }
      const title = wrapper.querySelector('.canvas-title-badge')
      if (hasColor) return { badge: paint(title), reference: paint(wrapper.querySelector(':scope > :is(.chat-card, .media-node)')) }
      const neutral = document.createElement('span')
      neutral.style.cssText = 'background: var(--card); border: 1px solid var(--line-strong)'
      wrapper.append(neutral)
      const colors = { badge: paint(title), reference: paint(neutral) }
      neutral.remove()
      return colors
    }, colored)
    assert.deepEqual(badge, reference, id + ' overview badge colors')
    return badge
  }

  await page.goto('http://127.0.0.1/?workspace=titles')
  await zoom(1)
  assert.equal(await page.locator('.zoom-controls').count(), 0)
  await page.evaluate(async () => { await document.fonts.ready })
  const original = await measure()
  const delta = await page.evaluate(() => Math.log2(1.2) / (navigator.userAgent.includes('Mac') ? 0.02 : 0.002))
  await wheelZoom(page, -delta)
  await compare(original, await readZoom(page))
  await wheelZoom(page, delta)
  await zoom(1)
  for (let step = 1; step <= 5; step++) {
    await wheelZoom(page, delta)
    if (step === 2 || step === 5) await compare(original, await readZoom(page), step === 5)
  }
  await page.mouse.move(2, 2)
  await checkBadgePaint('chat', true)
  await checkBadgePaint('note', true)
  const sheetDefault = await checkBadgePaint('sheet', false)
  await heading('sheet', true).click()
  await node('sheet').locator('.media-node-selected').waitFor()
  const palette = page.getByRole('group', { name: 'Цвет карточки', exact: true })
  const coloredSheet = page.locator('.react-flow__node.canvas-colored[data-id="sheet"]')
  await palette.getByRole('button', { name: 'Бирюзовый', exact: true }).click()
  await coloredSheet.waitFor()
  assert.notDeepEqual(await checkBadgePaint('sheet', true), sheetDefault)
  await palette.getByRole('button', { name: 'По умолчанию', exact: true }).click()
  await coloredSheet.waitFor({ state: 'detached' })
  await page.mouse.move(2, 2)
  assert.deepEqual(await checkBadgePaint('sheet', false), sheetDefault)
  assert.deepEqual(colorChanges, [{ ids: ['sheet'], color: '5' }, { ids: ['sheet'], color: null }])
  assert.deepEqual(errors, [])
  console.log('Canvas title size, color, nested cards and selection stay stable across zoom')
} finally {
  await browser.close()
}
