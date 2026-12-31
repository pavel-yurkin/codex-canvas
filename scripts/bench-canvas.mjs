// Run against a production build. Playwright intercepts every URL, including
// the workspace API, so this never contacts a running Orbis or Codex server.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const { chromium } = createRequire(import.meta.url)('playwright-core')
const dist = resolve(process.argv[2] ?? 'dist')
const notes = Array.from({ length: 600 }, (_, i) => ({
  id: 'm' + i, title: 'План ' + (i * 197 % 600), kind: 'markdown', path: i + '.md',
  x: (i % 30) * 350, y: Math.floor(i / 30) * 270, width: 320, height: 248, parentId: null,
}))
const messages = Array.from({ length: 80 }, (_, i) => ({
  role: i % 2 ? 'assistant' : 'user', text: 'Текст **' + i + '**\n\n- первый\n- второй\n\n[ссылка](https://example.org)',
}))
const chat = { id: 'c', kind: 'chat', title: 'Обсуждение', messages, x: 0, y: -150, width: 254, height: 110, parentId: null }
const board = { root: '/example', nodes: [...notes, chat], edges: [{ id: 'source', source: 'm0', target: 'c' }] }
const endpoints = {
  '/api/workspaces': { workspaces: [{ id: 'default', root: board.root, title: 'Example' }] },
  '/api/board': board,
  '/api/project/chats': { chats: [], nodes: [] },
  '/api/project/writer-locks': { locked: [] },
  '/api/models': { models: [] },
  '/api/markdown/links': { documents: notes, edges: [] },
}
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 960 } })
  const errors = []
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
  await page.addInitScript(() => {
    sessionStorage.clear()
    localStorage.setItem('codex-canvas-navigation', 'trackpad')
    localStorage.setItem('codex-canvas-tabs', JSON.stringify({
      focusedPane: 'right', panes: [
        { id: 'left', tabs: ['canvas'], activeId: 'canvas' },
        { id: 'right', tabs: ['c'], activeId: 'c' },
      ],
    }))
  })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  async function scriptTime() {
    const { metrics } = await cdp.send('Performance.getMetrics')
    return metrics.find(m => m.name === 'ScriptDuration').value * 1000
  }
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  const results = []
  for (let trial = 0; trial < 5; trial++) {
    await page.goto('http://127.0.0.1/?workspace=default')
    await page.waitForSelector('.chat-tab textarea')
    await page.waitForFunction(() => document.querySelectorAll('.board-flow .react-flow__node').length === 601
      && parseInt(document.querySelector('.zoom-controls span').textContent) < 55)
    await settle()
    const startup = await scriptTime()
    assert.equal(await page.locator('.chat-log .message').count(), messages.length)
    assert.equal(await page.locator('.note-overview').count(), 0)
    const input = page.locator('.chat-tab textarea')
    await input.fill('')
    await input.focus()
    const before = await scriptTime()
    await page.keyboard.type('0123456789')
    await settle()
    const typing = (await scriptTime()) - before
    assert.equal(await input.inputValue(), '0123456789')
    assert.equal(await page.locator('.chat-collapsed [data-canvas-title]').textContent(), chat.title)
    assert.equal(await page.locator('.chat-collapsed .card-status').count(), 0)
    assert.equal(await page.locator('.chat-log .message strong').last().textContent(), '79')
    results.push({ startup: Math.round(startup), typing: Math.round(typing) })
  }
  const flow = page.locator('.board-flow .react-flow__viewport')
  const transform = await flow.getAttribute('style')
  const box = await page.locator('.board-flow').boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, 100)
  await settle()
  assert.notEqual(await flow.getAttribute('style'), transform)
  const percent = page.locator('.zoom-controls span')
  const initial = await percent.innerText()
  await page.getByRole('button', { name: 'Увеличить', exact: true }).click()
  await page.waitForFunction(value => document.querySelector('.zoom-controls span').innerText !== value, initial)

  // An image may appear on disk while the unchanged note and chat are open.
  const thread = { ...chat, threadId: 'test', messages: [{ role: 'assistant', text: '[файл](a.png)' }] }
  endpoints['/api/board'] = { ...board, nodes: [notes[0], thread] }
  endpoints['/api/markdown/links'] = { documents: [notes[0]], edges: [] }
  endpoints['/api/nodes/m0/markdown'] = { markdown: '![файл](a.png)' }
  endpoints['/api/chat/c/generated-images'] = { images: [] }
  endpoints['/api/chat/c/activity'] = { activity: [] }
  let available = false
  await page.route('**/image?path=a.png', route => route.fulfill(available
    ? { contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') }
    : { status: 404 }))
  await page.goto('http://127.0.0.1/?workspace=default')
  // The replacement fixture shares the 601-card board's saved camera.
  // Fit these two cards before checking their full image previews.
  await page.getByRole('button', { name: 'Показать всю доску', exact: true }).click()
  await page.waitForFunction(() => document.querySelectorAll('.image-unavailable').length === 2)
  available = true
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.waitForFunction(() => ['.note-overview', '.chat-log'].every(selector =>
    document.querySelector(selector + ' .chat-image')?.naturalWidth > 0))
  assert.deepEqual(errors, [])
  const median = key => results.map(row => row[key]).sort((a, b) => a - b)[2]
  console.log({ chrome: browser.version(), results, medianScriptMs: { startup: median('startup'), typing: median('typing') } })
} finally {
  await browser.close()
}
