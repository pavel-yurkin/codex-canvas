// Exercise a built chat tab without contacting the user's server or Codex.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const { chromium, webkit } = createRequire(import.meta.url)('playwright-core')
const dist = resolve(process.argv[2] ?? 'dist')
const path = '/example/График 1 & 2.html'
const highlightedAnswer = '<mark>Проверка **выделения** и [ссылка](https://example.org).</mark>'
const answer = String.raw`<mark>Краткая сводка.</mark> Вероятность \(1/36\). **Среднее** равно \(\mu\).

visualize${JSON.stringify({ path, mode: 'wide' })}

### Разброс средних

\[
\mathrm{SD}(\bar X)=\frac{\sigma}{\sqrt n}.
\]

Здесь \(n\) — число бросков. Неподдерживаемая команда \(\unknowncommand{n}\).
` + '\nПример кода: `\\(x\\)` и `<mark>пример</mark>`.\n\n<small>Обычный HTML</small>'
const messages = [
  { role: 'user', text: 'Вопрос о вероятности. '.repeat(60) },
  { role: 'assistant', text: highlightedAnswer },
  { role: 'assistant', text: answer },
]
const chat = { id: 'c', kind: 'chat', title: 'Среднее', messages, x: 0, y: 0, width: 420, height: 340, parentId: null }
const deferred = {
  id: 'd', kind: 'chat', title: 'Недавний чат', deferredHistory: true, imported: true,
  preview: '<mark>Обрезанный ответ Codex…', x: 40, y: 380, width: 280, height: 150, parentId: null,
}
const endpoints = {
  '/api/workspaces': { workspaces: [{ id: 'default', root: '/example', title: 'Example' }] },
  '/api/board': { root: '/example', nodes: [chat, deferred], edges: [] },
  '/api/project/chats': { chats: [], nodes: [] },
  '/api/models': { models: [] },
  '/api/markdown/links': { documents: [], edges: [] },
}

const browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 420, height: 720 } })
  page.setDefaultTimeout(5000)
  const errors = []
  const charts = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const { origin, pathname, searchParams } = new URL(route.request().url())
    if (origin === 'http://127.0.0.1' && route.request().method() === 'GET') {
      if (endpoints[pathname]) return route.fulfill({ json: endpoints[pathname] })
      if (pathname === '/api/chat/c/visualization') {
        charts.push(searchParams.get('path'))
        return route.fulfill({ contentType: 'text/html', body: `
          <button onclick="this.textContent='30'">1</button>
          <script>try { parent.document.body.textContent = 'unsafe' } catch { document.body.dataset.sandbox = 'ok' }</script>` })
      }
      if (!pathname.startsWith('/api/')) return route.fulfill({ path: dist + (pathname === '/' ? '/index.html' : pathname) })
    }
    errors.push(pathname)
    return route.abort()
  })
  await page.addInitScript(() => {
    if (window === top) localStorage.setItem('codex-canvas-tabs', JSON.stringify({
      panes: [{ id: 'left', tabs: ['canvas', 'c'], activeId: 'c' }],
    }))
  })
  await page.goto('http://127.0.0.1/?workspace=default')
  const replies = page.locator('.chat-tab .assistant .message-body')
  const body = replies.last()
  await body.locator('.katex-display .mfrac .sqrt').waitFor()
  await page.evaluate(() => document.fonts.ready)
  await page.waitForFunction(() => {
    const log = document.querySelector('.chat-tab .chat-log')
    return log.scrollHeight - log.clientHeight - log.scrollTop < 2
  })
  const highlight = replies.first().locator('mark')
  assert.equal(await highlight.count(), 1)
  assert.equal(await highlight.locator('strong').textContent(), 'выделения')
  assert.equal(await highlight.getByRole('link', { name: 'ссылка' }).getAttribute('href'), 'https://example.org')
  assert.doesNotMatch(await highlight.textContent(), /<\/?mark>/)
  assert.equal(await body.locator('.katex').count(), 4)
  assert.deepEqual(await body.locator('code').allTextContents(), ['\\(x\\)', '<mark>пример</mark>'])
  assert.deepEqual(await body.locator('mark').allTextContents(), ['Краткая сводка.'])
  assert.equal(await body.locator('small').filter({ hasText: 'Обычный HTML' }).count(), 0)
  assert.match(await body.textContent(), /<small>Обычный HTML<\/small>/)
  assert.equal(await body.locator('[title="Не удалось отобразить формулу"]').textContent(), '\\unknowncommand{n}')
  assert.equal(await body.evaluate(el => el.scrollWidth <= el.clientWidth), true)
  assert.doesNotMatch(await body.textContent(), /visualize|\/example/)
  assert.deepEqual(charts, [])
  const trigger = body.getByRole('button', { name: /Открыть визуализацию/ })
  await trigger.click()
  const frame = page.frameLocator('dialog iframe')
  await frame.getByRole('button', { name: '1' }).click()
  assert.equal(await frame.getByRole('button').textContent(), '30')
  assert.equal(await frame.locator('body').getAttribute('data-sandbox'), 'ok')
  assert.deepEqual(charts, [path])
  await page.getByRole('button', { name: 'Закрыть визуализацию' }).click()
  await page.locator('dialog iframe').waitFor({ state: 'detached' })

  const log = page.locator('.chat-tab .chat-log')
  await log.evaluate(el => { el.scrollTop = 0 })
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await settle()
  await page.setViewportSize({ width: 510, height: 700 })
  await settle()
  assert.equal(await log.evaluate(el => el.scrollTop), 0)
  await page.setViewportSize({ width: 1120, height: 900 })
  await page.getByRole('tab', { name: 'Example', exact: true }).click()
  await page.getByRole('button', { name: 'Показать всю доску', exact: true }).click()
  const card = page.locator('.react-flow__node-chat[data-id="c"]')
  const compactAnswer = card.locator('.chat-preview .example-answer p')
  await compactAnswer.waitFor()
  assert.match(await compactAnswer.textContent(), /^Краткая сводка\. Вероятность /)
  const deferredPreview = page.locator('.react-flow__node-chat[data-id="d"] .chat-card > p')
  await deferredPreview.waitFor()
  assert.equal(await deferredPreview.textContent(), 'Обрезанный ответ Codex…')
  await card.getByRole('button', { name: 'Открыть чат', exact: true }).click()
  const cardHighlight = card.locator('.chat-log .assistant .message-body mark')
  await cardHighlight.first().waitFor({ state: 'attached' })
  assert.deepEqual(await cardHighlight.allTextContents(), ['Проверка выделения и ссылка.', 'Краткая сводка.'])
  assert.deepEqual(errors, [])
  console.log('Chat highlights, compact previews, literal HTML and code, math, sandboxed visualization and scroll position passed')
} finally {
  await browser.close()
}
