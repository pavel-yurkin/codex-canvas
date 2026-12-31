// Use a disposable browser context and intercept all traffic, including the website itself.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium, webkit } from 'playwright-core'

const dist = resolve(process.argv[2] ?? 'dist')
const app = 'http://127.0.0.1'
const guide = 'https://example.test/guide?page=2#details'
const help = 'https://example.test/help'
const link = { id: 'ref', kind: 'link', url: help, title: 'Справка', x: 80, y: 120, width: 320, height: 178 }
const endpoints = {
  '/api/workspaces': { workspaces: [{ id: 'default', root: '/example', title: 'Доска' }] },
  '/api/board': { root: '/example', nodes: [link], edges: [] },
  '/api/project/chats': { chats: [], nodes: [] },
  '/api/models': { models: [] },
  '/api/markdown/links': { documents: [], edges: [] },
  '/api/nodes/ref/link-preview': { title: link.title, hasImage: false },
}

const browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1380, height: 900 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('popup', popup => errors.push('Unexpected popup: ' + popup.url()))
  await page.context().route('**/*', route => {
    const request = route.request()
    const { origin, pathname } = new URL(request.url())
    if (origin === app && request.method() === 'GET') {
      if (endpoints[pathname]) return route.fulfill({ json: endpoints[pathname] })
      if (!pathname.startsWith('/api/')) return route.fulfill({ path: dist + (pathname === '/' ? '/index.html' : pathname) })
    }
    if (origin === 'https://example.test' && ['/guide', '/help'].includes(pathname) && request.isNavigationRequest()) {
      return route.fulfill({ contentType: 'text/html', body: '<h1>' + pathname + '</h1><input>' })
    }
    errors.push(request.method() + ' ' + request.url())
    return route.abort()
  })

  const button = name => page.getByRole('button', { name, exact: true })
  const add = button('Новая вкладка')
  const entry = page.getByLabel('Введите URL', { exact: true })
  const address = page.getByLabel('Адрес сайта', { exact: true })
  const frame = page.locator('iframe[title="Сайт"]')
  const site = frame.contentFrame().locator('iframe')
  const close = page.locator('.workspace-tab[data-active="true"] .workspace-tab-close')
  async function submit(input, value) {
    await input.fill(value)
    await input.press('Enter')
  }
  async function checkSite(url) {
    await site.contentFrame().getByRole('heading', { name: new URL(url).pathname }).waitFor()
    assert.equal(await site.getAttribute('src'), url)
    assert.equal(await address.inputValue(), url)
    const sandbox = await frame.getAttribute('sandbox')
    assert.notEqual(sandbox, null)
    assert.doesNotMatch(sandbox, /allow-top-navigation/)
  }

  await page.goto(app + '/?workspace=default')
  await add.click()
  assert.ok(await entry.evaluate(input => document.activeElement === input))
  const picker = page.getByRole('dialog', { name: 'Новая вкладка' })
  assert.deepEqual(await picker.getByRole('button', { name: /^(Открыть сайт|Новый чат)$/ }).allTextContents(),
    ['Открыть сайт', 'Новый чат'])
  await submit(entry, 'file:///local')
  await page.getByRole('alert').waitFor()
  assert.equal(await frame.count(), 0)
  await submit(entry, guide)
  await checkSite(guide)
  const field = site.contentFrame().locator('input')
  await field.fill('Keep this text')
  await page.getByRole('tab', { name: 'Доска', exact: true }).click()
  await frame.waitFor({ state: 'hidden' })
  await page.locator('.workspace-tabs [role="tab"]').last().click()
  assert.equal(await field.inputValue(), 'Keep this text')
  await button('Разделить рабочую область').click()
  await page.locator('.workspace-divider').waitFor()
  await page.locator('.workspace-pane[data-workspace-pane="right"] iframe[title="Сайт"]').waitFor()
  await page.reload()
  await page.locator('.workspace-divider').waitFor()
  await checkSite(guide)
  await close.click()
  await frame.waitFor({ state: 'detached' })
  await page.keyboard.press('Control+Shift+t')
  await checkSite(guide)
  await button('Объединить панели').click()
  await close.click()

  await page.locator('.media-node-link .media-node-heading').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Открыть во вкладке', exact: true }).click()
  await checkSite(help)
  await close.click()
  await page.locator('.media-node-link .media-node-heading').dblclick()
  await checkSite(help)
  await close.click()
  await add.click()
  await button('Открыть сайт').click()
  assert.equal(await address.inputValue(), '')
  for (const invalid of ['javascript:alert(1)', 'file:///local', 'https://user:pass@example.test/']) {
    await submit(address, invalid)
    assert.equal(await frame.count(), 0)
  }
  await submit(address, guide)
  await checkSite(guide)
  await address.fill('unsubmitted')
  await address.press('Escape')
  assert.equal(await address.inputValue(), guide)

  // Emulate WebView2's message boundary. No installed launcher or user profile is involved.
  await page.addInitScript(() => {
    if (window !== top) return
    window.orbiwiseWebTabs = true
    window.commands = []
    window.chrome ??= {}
    window.chrome.webview = Object.assign(new EventTarget(), {
      postMessage(message) { window.commands.push(message) },
    })
  })
  async function command(action) {
    await page.waitForFunction(action => window.commands.some(item => item.action === action), action)
    return page.evaluate(action => {
      const value = window.commands.findLast(item => item.action === action)
      window.commands.length = 0
      return value
    }, action)
  }
  await page.reload()
  const show = await command('show')
  assert.equal(show.type, 'web-tab')
  assert.equal(show.url, guide)
  assert.ok(show.width > 0 && show.height > 0 && show.x >= 0 && show.y > 0)
  assert.equal(await frame.count(), 0)
  await add.click()
  assert.equal((await command('hide')).id, show.id)
  await entry.press('Escape')
  assert.equal((await command('show')).id, show.id)
  await submit(address, help)
  const navigate = await command('navigate')
  assert.equal(navigate.id, show.id)
  assert.equal(navigate.url, help)
  await page.evaluate(data => window.chrome.webview.dispatchEvent(new MessageEvent('message', { data })), {
    type: 'web-tab', id: show.id, event: 'state', url: help + '#overview', title: 'Справка о вкладках',
    loading: false, canGoBack: true, canGoForward: false, error: '',
  })
  await page.getByRole('tab', { name: 'Справка о вкладках', exact: true }).waitFor()
  assert.equal(await address.inputValue(), help + '#overview')
  await button('Назад').click()
  assert.equal((await command('back')).id, show.id)
  assert.equal(await button('Вперёд').isDisabled(), true)
  await button('Обновить страницу').click()
  assert.equal((await command('reload')).id, show.id)
  await page.evaluate(id => window.chrome.webview.dispatchEvent(new MessageEvent('message', { data: {
    type: 'web-tab', id, event: 'shortcut', code: 'KeyL', shiftKey: false,
  } })), show.id)
  assert.ok(await address.evaluate(input => document.activeElement === input && input.selectionEnd === input.value.length))
  await close.click()
  assert.equal((await command('close')).id, show.id)
  assert.deepEqual(errors, [])
  console.log('Website picker, address validation, canvas links, preserved frames, split, reopen, restore and WebView2 messages passed')
} finally {
  await browser.close()
}
