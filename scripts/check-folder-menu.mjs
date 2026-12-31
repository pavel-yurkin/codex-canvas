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
  { id: 'c', title: 'Интервью', root: '/example/Исследования/Интервью', parentWorkspaceId: 'b', pathFromParent: 'Интервью' },
]
const unopened = { title: 'Материалы', path: 'Материалы', root: '/example/Исследования/Материалы' }
const grandchild = { title: 'Черновики', path: 'Материалы/Черновики', root: unopened.root + '/Черновики' }
const opened = { id: 'd', title: unopened.title, root: unopened.root, parentWorkspaceId: 'b', pathFromParent: unopened.path }
const localCard = { id: 'local-card', kind: 'sticky', title: 'На отдельном канвасе', text: 'Только во вложенной папке',
  parentId: null, x: 80, y: 80, width: 280, height: 190 }
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 750 } })
  page.setDefaultTimeout(4000)
  const errors = []
  const attachPaths = []
  const folderReads = []
  let discover = false
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', route => {
    const req = route.request()
    const { pathname, searchParams } = new URL(req.url())
    const send = (json, status = 200) => route.fulfill({ json, status })
    if (discover && req.method() === 'POST' && pathname === '/api/workspaces' && req.postDataJSON().path === unopened.root) {
      attachPaths.push(req.postDataJSON().path)
      if (!workspaces.includes(opened)) workspaces.push(opened)
      return send({ workspace: opened }, 201)
    }
    if (req.method() !== 'GET') {
      errors.push(req.method() + ' ' + pathname)
      return route.abort()
    }
    if (pathname === '/api/workspaces') return send({ workspaces })
    const [, id, endpoint] = pathname.match(/^\/api\/workspaces\/([^/]+)\/(.+)$/u) ?? []
    if (endpoint === 'board') return send({ root: workspaces.find(item => item.id === id).root,
      nodes: id === opened.id ? [localCard] : [], edges: [] })
    if (endpoint === 'folders') {
      const path = searchParams.get('path') ?? ''
      folderReads.push({ id, path })
      if (discover && id === 'b' && path === '') {
        const registered = { title: workspaces[2].title, root: workspaces[2].root, path: workspaces[2].pathFromParent, workspaceId: 'c' }
        return send({ folders: [registered, workspaces.includes(opened) ? { ...unopened, workspaceId: opened.id } : unopened] })
      }
      return send({ folders: discover && id === 'b' && path === unopened.path ? [grandchild] : [] })
    }
    if (endpoint === 'project/chats') return send({ chats: [], nodes: [] })
    if (endpoint === 'markdown/links') return send({ documents: [], edges: [] })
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
  const startChild = start.getByRole('button', { name: 'Интервью', exact: true })
  await startChild.waitFor()
  assert.equal(await startChild.locator('..').getAttribute('aria-level'), '2')
  assert.equal(await start.getByRole('button', { name: 'Исследования', exact: true }).locator('..').getAttribute('aria-level'), '1')
  await startChild.click()
  await trigger.click()
  await more('Интервью').waitFor()
  assert.equal(await panel.locator('[data-folder]').count(), 2)
  assert.equal(await more('Интервью').locator('..').getAttribute('aria-level'), '2')

  discover = true
  await page.evaluate(() => localStorage.removeItem('orbiwise-hidden-workspace-ids'))
  await page.goto('http://127.0.0.1/?workspace=b')
  await trigger.click()
  const primary = panel.getByRole('list', { name: 'Основная доска', exact: true })
  await primary.getByRole('button', { name: 'Исследования', exact: true }).waitFor()
  await panel.getByText('Другие доски', { exact: true }).waitFor()
  const child = panel.getByRole('button', { name: unopened.title, exact: true })
  await child.waitFor()
  assert.equal(await child.locator('..').getAttribute('aria-level'), '2')
  assert.equal(await panel.locator('[data-folder="b"]').locator('..').getAttribute('aria-level'), '1')
  await panel.getByRole('button', { name: `Развернуть «${unopened.title}»`, exact: true }).click()
  const discovered = panel.getByRole('button', { name: grandchild.title, exact: true })
  await discovered.waitFor()
  assert.equal(await discovered.locator('..').getAttribute('aria-level'), '3')
  assert.ok(folderReads.some(({ id, path }) => id === 'b' && path === unopened.path))
  assert.deepEqual(attachPaths, [])
  assert.ok(!workspaces.includes(opened))

  await child.click()
  await page.waitForURL('http://127.0.0.1/?workspace=' + opened.id)
  await page.getByRole('tab', { name: opened.title, exact: true }).waitFor()
  const ownCard = page.locator(`.react-flow__node[data-id="${localCard.id}"]`)
  await ownCard.waitFor()
  assert.equal(await ownCard.getByRole('textbox').inputValue(), localCard.text)
  assert.deepEqual(attachPaths, [unopened.root])
  const back = page.locator('.workspace-switcher-parent')
  assert.equal((await back.textContent()).trim(), 'Исследования')
  await back.click()
  await page.waitForURL('http://127.0.0.1/?workspace=b')
  await trigger.click()
  await panel.locator(`[data-folder="${opened.id}"]`).waitFor()
  assert.equal(await child.count(), 1)
  assert.equal(await ownCard.count(), 0)
  assert.deepEqual(attachPaths, [unopened.root])
  assert.deepEqual(errors, [])
  console.log('Folder hiding, restoration, Trash confirmation, nested discovery and separate canvases passed')
} finally {
  await browser.close()
}
