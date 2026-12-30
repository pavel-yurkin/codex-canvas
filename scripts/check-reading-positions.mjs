// Treat a split tab reload like a cold launch. All requests stay in Playwright.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium, webkit } from 'playwright-core'

const dist = resolve(process.argv[2] ?? 'dist')
const workspaces = ['one', 'two'].map(id => ({ id, root: '/' + id, title: id }))
const shape = { x: 0, y: 0, width: 420, height: 340, parentId: null }
const note = { ...shape, id: 'm', kind: 'markdown', title: 'Документ', path: 'Документ.md' }
const chat = { ...shape, x: 500, id: 'c', kind: 'chat', title: 'Чат', deferredHistory: true }
const markdown = Array.from({ length: 250 }, (_, i) => 'Номер строки ' + i).join('\n')
const messages = [{ role: 'assistant', text: 'Текст истории. '.repeat(400) }]

const browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 740 } })
  page.setDefaultTimeout(5000)
  const errors = []
  let waitForHistory
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', async route => {
    const { pathname } = new URL(route.request().url())
    const send = json => route.fulfill({ json })
    if (pathname === '/api/workspaces') return send({ workspaces })
    const [, id, endpoint] = pathname.match(/^\/api\/workspaces\/(one|two)\/(.+)$/) ?? []
    if (endpoint === 'board') return send({ root: '/' + id, nodes: [note, chat], edges: [] })
    if (endpoint === 'project/chats') return send({ chats: [], nodes: [] })
    if (endpoint === 'markdown/links') return send({ documents: [], edges: [] })
    if (endpoint === 'markdown/m' || endpoint === 'nodes/m/markdown') return send({ path: note.path, markdown, version: 1 })
    if (endpoint === 'chat/c/history') {
      await waitForHistory
      return send({ ...chat, messages, deferredHistory: false })
    }
    if (endpoint === 'models' || pathname === '/api/models') return send({ models: [] })
    if (!pathname.startsWith('/api/')) return route.fulfill({ path: dist + (pathname === '/' ? '/index.html' : pathname) })
    errors.push(pathname)
    return route.abort()
  })
  await page.addInitScript(() => {
    for (const id of ['one', 'two']) {
      const key = 'codex-canvas-tabs:' + id
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
        focusedPane: 'left', panes: [
          { id: 'left', tabs: ['canvas', 'm'], activeId: 'm' },
          { id: 'right', tabs: ['c'], activeId: 'c' },
        ],
      }))
    }
  })
  const log = page.locator('.chat-tab [role="log"]')
  const editor = page.locator('.md-editor .cm-scroller')
  const raw = page.getByRole('button', { name: 'Разметка', exact: true })
  const backlinks = page.locator('.md-editor-backlinks')
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const ready = async () => {
    await Promise.all([log.waitFor(), editor.waitFor()])
    await page.evaluate(() => document.fonts.ready)
    await settle()
    assert.equal(await page.locator('.workspace-header[data-focused="true"]').getAttribute('data-workspace-pane'), 'left')
    assert.equal(await page.locator('.chat-tab :focus').count(), 0)
  }
  const expectDefault = async () => {
    await ready()
    assert.equal(await editor.evaluate(el => el.scrollTop), 0)
    assert.ok(await log.evaluate(el => el.scrollHeight > el.clientHeight && el.scrollHeight - el.scrollTop - el.clientHeight < 2))
    assert.equal(await raw.getAttribute('aria-pressed'), 'false')
    assert.equal(await backlinks.evaluate(el => el.open), true)
  }
  const expectPosition = async () => {
    await ready()
    const offset = await editor.evaluate(el => el.scrollTop)
    assert.ok(Math.abs(offset - previous) <= 2, 'Editor restored to ' + offset)
    assert.equal(await log.evaluate(el => el.scrollTop), 415)
    assert.equal(await raw.getAttribute('aria-pressed'), 'true')
    assert.equal(await backlinks.evaluate(el => el.open), false)
  }
  const open = id => page.goto('http://127.0.0.1/?workspace=' + id)
  await open('one')
  await expectDefault()
  await raw.click()
  await backlinks.locator('summary').click()
  await settle()
  await editor.evaluate(el => { el.scrollTop = 875 })
  await log.evaluate(el => { el.scrollTop = 415 })
  await settle()
  const previous = await editor.evaluate(el => el.scrollTop)
  assert.ok(previous > 820 && previous < 930)
  await page.reload()
  await expectPosition()
  await open('two')
  await expectDefault()
  await open('one')
  await expectPosition()
  await raw.click()
  await backlinks.locator('summary').click()
  await settle()
  await editor.evaluate(el => { el.scrollTop = 0 })
  await log.evaluate(el => { el.scrollTop = el.scrollHeight })
  await settle()
  await page.reload()
  await expectDefault()
  // Moving focus before a background history request completes must stick.
  await page.locator('.chat-tab textarea').click()
  const gate = Promise.withResolvers()
  waitForHistory = gate.promise
  await page.reload()
  await editor.locator('.cm-content').click()
  gate.resolve()
  await ready()
  assert.equal(await editor.locator('.cm-content:focus').count(), 1)
  assert.deepEqual(errors, [])
  console.log('Split Markdown and chat positions, deferred history, focus and workspace isolation passed')
} finally {
  await browser.close()
}
