// Production browser check. Use local, in-memory responses only.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { readZoom, wheelZoom } from './browser-viewport.mjs'

const { chromium } = createRequire(import.meta.url)('playwright-core')
const dist = resolve(process.argv[2] ?? 'dist')
const count = 2000
const documents = Array.from({ length: count }, (_, i) => ({
  id: 'm' + i, title: 'План ' + i, path: i + '.md', kind: 'markdown',
}))
const edges = []
let seed = 42
const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32
for (let i = 1; i < count; i++) {
  edges.push({ id: 'chain' + i, source: 'm' + (i - 1), target: 'm' + i })
  if (i > 4 && random() < 0.5) {
    edges.push({ id: 'link' + i, source: 'm' + Math.floor(random() * (i - 1)), target: 'm' + i })
  }
}
const endpoints = {
  '/api/workspaces': { workspaces: [{ id: 'default', root: '/example', title: 'Example' }] },
  '/api/board': { root: '/example', nodes: [], edges: [] },
  '/api/project/chats': { chats: [], nodes: [] },
  '/api/models': { models: [] },
  '/api/markdown/links': { documents, edges },
  '/api/drawing': { strokes: [] },
  '/api/markdown/m0': { path: '0.md', markdown: '# План 0', version: '1' },
}
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(8000)
  const errors = []
  let workerStarted = false
  page.on('worker', worker => { if (worker.url().includes('graph-routing')) workerStarted = true })
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const { pathname } = new URL(route.request().url())
    if (endpoints[pathname]) return route.fulfill({ json: endpoints[pathname] })
    if (pathname.startsWith('/api/')) {
      errors.push(pathname)
      return route.abort()
    }
    return route.fulfill({ path: dist + (pathname === '/' ? '/index.html' : pathname) })
  })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  async function scriptTime() {
    const { metrics } = await cdp.send('Performance.getMetrics')
    return metrics.find(m => m.name === 'ScriptDuration').value * 1000
  }
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  const results = []
  const node = page.locator('.react-flow__node-relationship[data-id=m0]')
  for (let trial = 0; trial < 5; trial++) {
    if (trial) await page.getByRole('button', { name: 'Курсор', exact: true }).click()
    await page.goto('http://127.0.0.1/?workspace=default')
    const graph = page.getByRole('button', { name: 'Граф', exact: true })
    await graph.waitFor()
    await settle()
    const before = await scriptTime()
    await graph.click()
    await node.waitFor()
    await settle()
    const mounted = await scriptTime()
    assert.equal(await page.locator('.react-flow__node-relationship').count(), count)
    await node.press('Space')
    await page.locator('.relationship-edge-active').first().waitFor({ state: 'attached' })
    await settle()
    results.push({ mount: Math.round(mounted - before), highlight: Math.round((await scriptTime()) - mounted) })
  }
  // Once the worker finishes, each visible link is represented by a move
  // command, including routes that detour around obstacles.
  await page.waitForFunction(() => [...document.querySelectorAll('.relationship-lines path')].some(path =>
    path.getAttribute('d').includes('Q')))
  assert.ok(workerStarted)
  const paths = page.locator('.relationship-lines path')
  assert.equal(await paths.count(), 2)
  assert.equal(await paths.evaluateAll(items =>
    items.reduce((sum, item) => sum + item.getAttribute('d').split('M').length - 1, 0)), edges.length)
  assert.equal(await page.locator('.relationship-selected-label').innerText(), 'План 0')
  assert.equal(await node.getAttribute('aria-pressed'), 'true')
  await node.press('Space')
  await page.locator('.relationship-selected-label').waitFor({ state: 'detached' })
  assert.equal(await node.getAttribute('aria-pressed'), 'false')
  assert.equal(await page.locator('.relationship-node-adjacent').count(), 0)
  assert.equal(await page.locator('.relationship-edge-active').count(), 0)
  await node.press('Space')
  await page.locator('.relationship-selected-label').waitFor()
  assert.equal(await page.locator('.relationship-node-adjacent').count(),
    edges.filter(edge => edge.source === 'm0' || edge.target === 'm0').length)

  // Use a smaller graph to check node and folder dragging at readable zoom.
  endpoints['/api/markdown/links'] = { documents: documents.slice(0, 8), edges: edges.filter(edge => +edge.target.slice(1) < 8) }
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await page.getByRole('button', { name: 'Граф', exact: true }).click()
  await node.waitFor()
  await settle()
  const dot = node.locator('.relationship-dot')
  const reset = page.getByRole('button', { name: 'Сбросить раскладку' })
  const folders = page.getByRole('button', { name: 'По папкам' })
  const heading = page.locator('.relationship-folder-heading')
  async function checkEndpoint() {
    await settle()
    const { x, y } = await paths.first().evaluate(path => {
      const first = path.getPointAtLength(0).matrixTransform(path.getScreenCTM())
      return { x: first.x, y: first.y }
    })
    const box = await dot.boundingBox()
    assert.ok(Math.hypot(box.x + box.width / 2 - x, box.y + box.height / 2 - y) < 1)
    return { x, y }
  }
  async function drag(target, dx, dy) {
    const { x, y, width, height } = await target.boundingBox()
    await page.mouse.move(x + width / 2, y + height / 2)
    await page.mouse.down()
    await page.mouse.move(x + width / 2 + dx, y + height / 2 + dy, { steps: 4 })
    await checkEndpoint()
    await page.mouse.up()
    return checkEndpoint()
  }
  const start = await checkEndpoint()
  const moved = await drag(dot, -40, 20)
  // React Flow may use the first pointer move to cross its drag threshold.
  assert.ok(start.x - moved.x >= 29 && moved.y - start.y >= 14)
  const translated = await drag(heading, 32, 24)
  assert.ok(translated.x - moved.x >= 23 && translated.y - moved.y >= 17)
  await heading.click()
  assert.equal(await page.locator('.relationship-node-member').count(), 8)
  await folders.click()
  assert.equal(await heading.count(), 0)
  assert.ok(await reset.isDisabled())
  await checkEndpoint()
  await folders.click()
  assert.ok(await reset.isEnabled())
  await reset.click()
  const restored = await checkEndpoint()
  assert.ok(Math.hypot(restored.x - start.x, restored.y - start.y) < 1)
  assert.equal(await page.locator('.zoom-controls').count(), 0)
  const graphFlow = '#relationship-flow'
  const fittedZoom = await readZoom(page, graphFlow)
  await wheelZoom(page, 180, graphFlow)
  assert.ok(await readZoom(page, graphFlow) < fittedZoom)
  await page.keyboard.press('0')
  await page.waitForFunction(zoom => {
    const viewport = document.querySelector('#relationship-flow .react-flow__viewport')
    return Math.abs(new DOMMatrixReadOnly(getComputedStyle(viewport).transform).a - zoom) < 0.001
  }, fittedZoom)
  await node.press('Enter')
  await page.locator('.md-editor .cm-content').getByText('План 0', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  const median = key => results.map(row => row[key]).sort((a, b) => a - b)[2]
  console.log({ cards: count, edges: edges.length, results, medianScriptMs: { mount: median('mount'), highlight: median('highlight') } })
} finally {
  await browser.close()
}
