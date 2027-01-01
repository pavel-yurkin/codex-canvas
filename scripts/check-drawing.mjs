// Exercise the built UI against a temporary drawing file, without a Codex session.
import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, webkit } from 'playwright-core'
import { hasDrawing, patchDrawing, readDrawing } from '../server/drawing.js'
import { readZoom, wheelZoom } from './browser-viewport.mjs'

const dist = resolve(process.argv[2] ?? 'dist')
const browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
const root = await realpath(await mkdtemp(join(tmpdir(), 'orbiwise-drawing-')))
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2 })
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
  let cards = []
  await page.route('**/*', route => {
    const req = route.request()
    const { pathname } = new URL(req.url())
    const send = json => route.fulfill({ json })
    if (pathname === '/api/workspaces') return send({ workspaces: [{ id: 'test', title: 'Проверка', root }] })
    const api = pathname.replace('/api/workspaces/test/', '/')
    if (api === '/board') return send({ root, nodes: cards, edges: [], hasDrawing: hasDrawing(root) })
    if (api === '/project/chats') return send({ chats: [], nodes: [] })
    if (api === '/markdown/links') return send({ documents: [], folders: [], edges: [] })
    if (api === '/drawing' && req.method() === 'GET') return send({ strokes: readDrawing(root) })
    if (api === '/drawing' && req.method() === 'PATCH') return send(patchDrawing(root, req.postDataJSON()))
    if (pathname.startsWith('/api/')) {
      errors.push(req.method() + ' ' + pathname)
      return route.abort()
    }
    return route.fulfill({ path: dist + (pathname === '/' ? '/index.html' : pathname) })
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const dock = page.locator('.drawing-dock')
  const drawing = page.locator('.drawing-layer[data-count]')
  const drag = async (x, y, endX, endY, steps = 8) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(endX, endY, { steps })
    await page.mouse.up()
  }
  async function check(n) {
    await page.locator('.drawing-layer[data-count="' + n + '"]').waitFor()
    for (let i = 0; i < 80 && readDrawing(root).length !== n; i++) await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(readDrawing(root).length, n)
  }
  function hasPixel(x, y) {
    return drawing.evaluate((el, [x, y]) => {
      const box = el.getBoundingClientRect()
      const column = Math.round((x - box.x) * el.width / box.width)
      const row = Math.round((y - box.y) * el.height / box.height)
      return el.getContext('2d').getImageData(column - 2, row - 2, 5, 5).data.some(value => value > 0)
    }, [x, y])
  }
  await page.goto('http://127.0.0.1/?workspace=test')
  await page.locator('.canvas-empty').waitFor()
  await page.keyboard.press('p')
  await dock.waitFor()
  await button('Голубой').click()
  await button('Толщина 8').click()
  await drag(430, 280, 590, 320)
  await check(1)
  assert.equal(await hasPixel(510, 300), true)
  assert.equal(readDrawing(root)[0].color, '#70beff')
  assert.equal(readDrawing(root)[0].width, 8)
  await page.keyboard.press('BracketLeft')
  await page.keyboard.press('i')
  await drag(700, 300, 930, 300)
  await check(2)
  assert.equal(readDrawing(root)[1].width, 20)
  await page.keyboard.press('r')
  await page.keyboard.down('Shift')
  await drag(420, 400, 580, 485)
  await page.keyboard.up('Shift')
  await check(3)
  const [x0, y0, x1, y1] = readDrawing(root)[2].points
  assert.equal(x1 - x0, y1 - y0)
  await page.keyboard.press('o')
  await drag(920, 400, 1120, 545)
  await page.keyboard.press('a')
  await drag(620, 480, 875, 480)
  await page.keyboard.press('d')
  await drag(740, 560, 740, 660)
  await check(6)
  assert.deepEqual(readDrawing(root).map(item => item.kind), ['pen', 'marker', 'rectangle', 'ellipse', 'arrow', 'line'])
  if (process.argv[3]) await page.screenshot({ path: resolve(process.argv[3]) })
  await page.keyboard.press('e')
  await drag(640, 590, 810, 590, 1)
  await check(5)
  await page.keyboard.press('Control+z')
  await check(6)
  await page.keyboard.press('Control+Shift+z')
  await check(5)
  await button('Отменить штрих').click()
  await check(6)
  await page.keyboard.down('Space')
  await drag(840, 500, 930, 550)
  await page.keyboard.up('Space')
  await check(6)
  assert.equal(await hasPixel(600, 350), true)
  assert.equal(await hasPixel(510, 300), false)
  const zoomBefore = await readZoom(page)
  await wheelZoom(page, -320)
  assert.ok(await readZoom(page) >= zoomBefore * 1.2)
  await page.keyboard.press('b')
  await drag(920, 420, 1080, 420)
  await check(7)
  const [xStart, yStart] = readDrawing(root).at(-1).points
  const projected = () => page.locator('.board-flow .react-flow__viewport').evaluate((viewport, [x, y]) => {
    const box = viewport.closest('.board-flow').getBoundingClientRect()
    const { a, e, f } = new DOMMatrix(getComputedStyle(viewport).transform)
    return [box.x + x * a + e, box.y + y * a + f]
  }, [xStart, yStart])
  const [sx, sy] = await projected()
  assert.ok(Math.abs(sx - 920) < 1 && Math.abs(sy - 420) < 1)
  await page.keyboard.down('Space')
  await drag(710, 300, 610, 375)
  await page.keyboard.up('Space')
  const [px, py] = await projected()
  assert.ok(Math.abs(px - 820) < 1 && Math.abs(py - 495) < 1)
  assert.equal(await hasPixel(px, py), true)
  await page.keyboard.press('Control+z')
  await check(6)
  await page.keyboard.press('Escape')
  await dock.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.canvas-empty').isVisible(), false)
  await page.reload()
  await check(6)
  const [restoredX, restoredY] = await projected()
  assert.ok(Math.abs(restoredX - px) < 1 && Math.abs(restoredY - py) < 1)
  await page.setViewportSize({ width: 405, height: 840 })
  await page.keyboard.press('p')
  await dock.waitFor()
  const box = await dock.boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= 405)
  await button('Прямоугольник').click()
  await button('Толщина 2').click()
  await page.reload()
  await dock.waitFor()
  for (const label of ['Прямоугольник', 'Толщина 2', 'Голубой']) {
    assert.equal(await button(label).getAttribute('aria-pressed'), 'true')
  }
  await button('Закончить рисование').click()
  await dock.waitFor({ state: 'hidden' })
  cards = [{ id: 'sticky', kind: 'sticky', title: 'Пример', text: 'Текст', x: 90, y: 120, width: 240, height: 170 }]
  // This fixture replaces the entire board, including its camera.
  await page.evaluate(() => localStorage.removeItem('orbiwise-viewport:test'))
  await page.reload()
  await check(6)
  const sticky = page.locator('.react-flow__node-sticky')
  await sticky.locator('.sticky-text').click()
  assert.equal(await sticky.locator('.sticky-text').evaluate(el => el === document.activeElement), true)
  await sticky.locator('.media-node-heading').click({ position: { x: 8, y: 10 } })
  await page.locator('.react-flow__node-sticky.selected').waitFor()
  assert.deepEqual(errors, [])
  console.log('Drawing tools, color, size, Shift, fast eraser, undo/redo, zoom pane, reload, narrow view and card selection passed')
} finally {
  await browser.close()
  await rm(root, { force: true, recursive: true })
}
