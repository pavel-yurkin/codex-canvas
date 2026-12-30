// Exercise the folder switcher against a synthetic catalog without touching disk.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const { chromium, webkit } = createRequire(import.meta.url)('playwright-core')
const dist = resolve(process.argv[2] ?? 'dist')
const browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
const workspaces = [
  { id: 'a', title: 'План запуска', root: '/example/План запуска' },
  { id: 'b', title: 'Исследования', root: '/example/Исследования' },
  { id: 'c', title: 'Интервью', root: '/example/Интервью', parentWorkspaceId: 'b' },
]
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 750 } })
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', route => {
    const req = route.request()
    const { pathname } = new URL(req.url())
    if (req.method() !== 'GET') {
      errors.push(req.method() + ' ' + pathname)
      return route.abort()
    }
    if (pathname === '/api/workspaces') return route.fulfill({ json: { workspaces } })
    if (pathname.endsWith('/board')) return route.fulfill({ json: { root: workspaces[2].root, nodes: [], edges: [] } })
    if (pathname.endsWith('/project/chats')) return route.fulfill({ json: { chats: [], nodes: [] } })
    if (pathname.endsWith('/markdown/links')) return route.fulfill({ json: { documents: [], edges: [] } })
    return route.fulfill({ path: dist + (pathname === '/' ? '/index.html' : pathname) })
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const more = name => button('Действия с папкой «' + name + '»')
  const trigger = page.locator('.workspace-switcher-trigger')
  const panel = page.locator('.workspace-switcher-panel')
  const shot = async name => {
    if (process.argv[3]) await panel.screenshot({ path: resolve(process.argv[3], name + '.png') })
  }
  async function hide(name) {
    await more(name).click()
    await button('Убрать из списка').click()
    await more(name).waitFor({ state: 'detached' })
    assert.equal(await panel.isVisible(), true)
  }
  await page.goto('http://127.0.0.1/?workspace=c')
  await trigger.click()
  await shot('menu')
  await more('Исследования').click()
  await shot('actions')
  await page.keyboard.press('Escape')
  await more('Исследования').waitFor()
  await hide('Исследования')
  assert.equal(await more('Интервью').locator('..').getAttribute('aria-level'), '1')
  assert.equal(await page.locator('.workspace-switcher-parent').getAttribute('title'), 'К родительской доске «Исследования»')
  await hide('Интервью')
  assert.equal((await trigger.textContent()).trim(), 'Интервью')
  assert.equal(new URL(page.url()).search, '?workspace=c')
  await page.reload()
  await trigger.click()
  assert.equal(await panel.locator('[data-folder]').count(), 1)
  await hide('План запуска')
  await button('Скрытые папки · 3').click()
  await shot('hidden')
  await button('Вернуть в список «Исследования»').click()
  await more('Исследования').click()
  await button(process.platform === 'win32' ? 'В Корзину…' : 'В Корзину macOS…').click()
  await button('В Корзину').waitFor()
  await button('Отмена').click()
  await trigger.click()
  await button('Закрыть папку').click()
  const start = page.getByRole('navigation', { name: 'Мои папки' })
  await start.getByRole('button', { name: 'Интервью' }).click()
  await trigger.click()
  await more('Интервью').waitFor()
  assert.equal(await panel.locator('[data-folder]').count(), 2)
  assert.equal(await more('Интервью').locator('..').getAttribute('aria-level'), '2')
  assert.deepEqual(errors, [])
  console.log('Folder hiding, restoration, keyboard navigation and Trash confirmation passed')
} finally {
  await browser.close()
}
