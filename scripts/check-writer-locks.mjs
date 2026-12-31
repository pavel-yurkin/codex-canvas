// Use a disposable page and simulate the Windows handoff without starting Codex.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium, webkit } from 'playwright-core'

const dist = resolve(process.argv[2] ?? 'dist')
const app = 'http://127.0.0.1'
const chat = (id, x, y, width, height) => ({
  id, kind: 'chat', title: 'Чат ' + id, threadId: crypto.randomUUID(), x, y, width, height,
  messages: [{ role: 'assistant', text: 'Сохранённая переписка' }],
})
const compact = chat('compact', 0, 0, 200, 105)
const inline = chat('inline', 245, 0, 360, 280)
const free = chat('free', 0, 340, 380, 280)
const endpoints = {
  '/api/workspaces': { workspaces: [{ id: 'default', root: '/example', title: 'Доска' }] },
  '/api/board': { root: '/example', nodes: [compact, inline, free], edges: [] },
  '/api/project/chats': { chats: [], nodes: [] },
  '/api/markdown/links': { documents: [], edges: [] },
  '/api/models': { models: [] },
}
const browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(7500)
  const errors = []
  const sent = []
  const opened = []
  let locked = [compact.id, inline.id]
  let canCheck = true
  let snapshot
  page.on('pageerror', error => errors.push(error.message))
  page.on('popup', popup => errors.push('Unexpected popup ' + popup.url()))
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { value: 'Win32' })
    new MutationObserver((_, observer) => {
      const card = document.querySelector('.react-flow__node[data-id="compact"] .chat-card')
      if (!card) return
      window.firstWriterStatus = card.hasAttribute('data-writer-locked')
      observer.disconnect()
    }).observe(document, { childList: true, subtree: true })
    document.addEventListener('click', event => {
      if (event.target.closest('a[href^="codex:"]')) event.preventDefault()
    }, true)
  })
  await page.route('**/*', route => {
    const request = route.request()
    const { origin, pathname } = new URL(request.url())
    const send = json => route.fulfill({ json })
    if (origin === app && request.method() === 'GET') {
      if (endpoints[pathname]) return send(endpoints[pathname])
      if (pathname === '/api/project/writer-locks') return canCheck ? send({ locked }) : route.fulfill({ status: 404, json: {} })
      if (pathname === '/writer-locks/default.json') return snapshot ? send(snapshot) : route.fulfill({ status: 404, json: {} })
      if (pathname.endsWith('/generated-images')) return send({ images: [] })
      if (pathname.endsWith('/activity')) return send({ activity: [] })
      if (!pathname.startsWith('/api/')) return route.fulfill({ path: dist + (pathname === '/' ? '/index.html' : pathname) })
    }
    if (origin === app && request.method() === 'POST') {
      if (pathname === '/api/chat/compact/open-codex') {
        opened.push(pathname)
        return send({ opened: 'codex' })
      }
      if (pathname === '/api/chat/compact/send') {
        sent.push(request.postDataJSON().text)
        locked = [compact.id]
        const message = 'thread ' + compact.threadId + ' already has an active writer'
        return route.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'error', message }) + '\n' })
      }
    }
    errors.push(request.method() + ' ' + request.url())
    return route.abort()
  })

  const card = node => page.locator(`.react-flow__node[data-id="${node.id}"] .chat-card`)
  const notice = container => container.locator('.chat-writer-notice')
  const sendButton = container => container.locator('.editor-send[type=submit]')
  const tab = page.locator('.chat-tab[data-chat-id="compact"]')
  const refresh = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
  async function checkNotice(container, node) {
    const banner = notice(container)
    await banner.waitFor()
    assert.equal(await container.getAttribute('data-writer-locked'), 'true')
    assert.equal(await banner.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 223, 0)')
    const link = banner.getByRole('link', { name: 'Открыть в Codex', exact: true })
    assert.equal(await link.getAttribute('href'), 'codex://threads/' + node.threadId)
    assert.ok(await link.evaluate(el => {
      const bounds = el.getBoundingClientRect()
      const parent = el.closest('.chat-tab, .chat-card').getBoundingClientRect()
      return bounds.left >= parent.left && bounds.right <= parent.right && bounds.bottom <= parent.bottom
    }), 'The highlighted action must fit inside the chat')
    return link
  }

  await page.goto(app + '/?workspace=default')
  await card(compact).hover()
  const handoff = await checkNotice(card(compact), compact)
  assert.equal(await page.evaluate(() => window.firstWriterStatus), true, 'Check ownership before painting the first card')
  await checkNotice(card(inline), inline)
  assert.equal(await notice(card(free)).count(), 0)
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/open-codex')), handoff.click()])
  assert.deepEqual(opened, ['/api/chat/compact/open-codex'])
  assert.equal(await card(compact).evaluate(el => el.classList.contains('chat-expanded')), false)
  await card(compact).locator('[data-canvas-title]').dblclick()
  await checkNotice(card(compact).and(page.locator('.chat-expanded')), compact)
  const draft = 'Черновик для продолжения'
  const composer = card(compact).locator('textarea')
  await composer.fill(draft)
  assert.ok(await sendButton(card(compact)).isDisabled())
  await composer.press('Enter')
  await card(compact).getByRole('button', { name: 'Открыть чат в отдельной вкладке' }).click()
  await checkNotice(tab, compact)
  await page.setViewportSize({ width: 380, height: 720 })
  await checkNotice(tab, compact)
  const editor = tab.locator('textarea')
  assert.equal(await editor.inputValue(), draft)
  assert.ok(await sendButton(tab).isDisabled())
  assert.deepEqual(sent, [])

  locked = []
  await refresh()
  await notice(tab).waitFor({ state: 'detached' })
  assert.equal(await editor.inputValue(), draft)
  assert.ok(await sendButton(tab).isEnabled())
  // Another client can take the writer between the status check and Enter.
  canCheck = false
  await editor.press('Enter')
  await checkNotice(tab, compact)
  assert.deepEqual(sent, [draft])
  assert.equal(await editor.inputValue(), draft)
  assert.ok(await sendButton(tab).isDisabled())
  assert.doesNotMatch(await page.locator('body').innerText(), /already has an active writer/)
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/project/writer-locks') && response.status() === 404), refresh()])
  await checkNotice(tab, compact)
  await page.reload()
  await checkNotice(tab, compact)
  await notice(tab).getByText('Чат был открыт в Codex').waitFor()
  assert.ok(await sendButton(tab).isDisabled())
  await tab.getByRole('button', { name: 'Снять отметку и разрешить повторную отправку' }).click()
  await notice(tab).waitFor({ state: 'detached' })
  assert.ok(await sendButton(tab).isEnabled())
  await page.reload()
  await tab.locator('textarea').waitFor()
  assert.equal(await notice(tab).count(), 0)
  await page.evaluate(() => localStorage.removeItem('orbiwise-writer-locks:default'))
  snapshot = { locked: [compact.id], checkedAt: Date.now() }
  await page.reload()
  await checkNotice(tab, compact)
  await notice(tab).getByText('Чат был открыт в Codex').waitFor()
  canCheck = true
  await refresh()
  await notice(tab).getByText('Чат открыт в Codex').waitFor()
  locked = []
  await page.reload()
  await tab.locator('textarea').waitFor()
  assert.equal(await notice(tab).count(), 0, 'Live release must override a previous lock')
  assert.equal(await editor.inputValue(), draft)
  assert.deepEqual(sent, [draft])
  assert.deepEqual(errors, [])
  console.log('First render, Codex handoff, unlock, late conflict, offline reload, snapshot, dismissal and draft retention passed')
} finally {
  await browser.close()
}
