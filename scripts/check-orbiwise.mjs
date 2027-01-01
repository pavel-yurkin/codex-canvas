// Production UI + real HTTP storage, with only the external CLI replaced.
import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, writeFile, readFile, readdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium, webkit } from 'playwright-core'
import { themes } from '../src/appearance.js'
import { fitCanvas } from './browser-viewport.mjs'

const tmp = await realpath(await mkdtemp(join(tmpdir(), 'orbiwise-ui-')))
const cli = join(tmp, 'mock.mjs')
const log = join(tmp, 'turn.json')
const titleTurnLog = join(tmp, 'title-turn.json')
const namesLog = join(tmp, 'thread-names.jsonl')
const generatedTitle = 'Подготовка маршрута по карте'
const fixture = `#!/usr/bin/env node
import { createInterface } from 'node:readline'
import { appendFileSync, writeFileSync } from 'node:fs'
const send = value => console.log(JSON.stringify(value))
const threads = new Map()
for await (const line of createInterface({input:process.stdin})) {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) continue
  let result = {data:[]}
  if (method === 'thread/start') {
    const thread = { id: 'temporary-thread-' + (threads.size + 1), cwd: params.cwd, name: null,
      ephemeral: params.ephemeral, turns: [] }
    threads.set(thread.id, thread)
    result = { thread, approvalPolicy: 'on-request', sandbox: { type: 'readOnly', networkAccess: false } }
  }
  if (method === 'thread/unsubscribe' && threads.get(params.threadId)?.ephemeral) {
    threads.delete(params.threadId)
    result = { status: 'unsubscribed' }
  }
  if (method === 'thread/read' || method === 'thread/resume') result = { thread: threads.get(params.threadId) }
  if (method === 'thread/name/set') {
    threads.get(params.threadId).name = params.name
    appendFileSync(process.env.TEST_THREAD_NAMES, JSON.stringify(params) + '\\n')
    result = {}
  }
  const generatingTitle = method === 'turn/start' && threads.get(params.threadId)?.ephemeral
  if (method === 'turn/start') {
    writeFileSync(generatingTitle ? process.env.TEST_TITLE_TURN : process.env.TEST_LOG, JSON.stringify(params))
    result = { turn: { id: 'sample-turn' } }
  }
  send({ id, result })
  if (method === 'turn/start') {
    const answer = {type:'agentMessage', id:'reply', phase:'final_answer',
      text: generatingTitle ? ${JSON.stringify(JSON.stringify({ title: generatedTitle }))} : 'Готово. См. [[Карта]].'}
    const turn = {...result.turn, status:'completed', items:[{type:'userMessage', content:params.input}, answer]}
    threads.get(params.threadId).turns.push(turn)
    send({ method:'turn/completed', params:{threadId:params.threadId, turn} })
  }
}
`
await writeFile(cli, fixture, { mode: 0o700 })
const server = spawn(process.execPath, ['server/index.js'], {
  env: { ...process.env, PORT: '0', CODEX_HOME: tmp, TEST_LOG: log, TEST_TITLE_TURN: titleTurnLog,
    TEST_THREAD_NAMES: namesLog, CANVAS_CODEX_BIN: cli,
    CANVAS_VAULT_DIR: join(tmp, 'legacy'), CANVAS_WORKSPACES_DIR: join(tmp, 'storage') },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser, page
try {
  const [line] = await once(createInterface({ input: server.stdout }), 'line', { signal: AbortSignal.timeout(6000) })
  const base = line.match(/http:\/\/127\.0\.0\.1:\d+/u)[0]
  const request = async (path, body) => {
    const response = await fetch(base + '/api' + path, body && {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)})
    const data = await response.json()
    assert.ok(response.ok, path + ' ' + JSON.stringify(data))
    return data
  }
  assert.equal((await request('/health')).app, 'orbiwise')
  assert.deepEqual((await request('/workspaces')).workspaces, [])
  assert.deepEqual((await request('/board')).nodes, [])
  browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({channel:'chrome'})
  page = await browser.newPage({ viewport: {width:1512, height:940} })
  const errors = []
  page.setDefaultTimeout(5500)
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
  page.on('response', r => { if (!r.ok() && r.status() >= 400) errors.push(r.status() + ' ' + r.url()) })
  const button = name => page.getByRole('button',{name, exact:true})
  const tool = label => page.locator('.tool-dock [aria-label="'+label+'"]')
  const md = page.locator('.cm-content')
  const toBoard = () => page.getByRole('tab',{name:'Идеи'}).click()
  const shot = async name => {
    if (process.env.SHOTS) await page.screenshot({path:join(process.env.SHOTS, name + '.png')})
  }
  await page.goto(base)
  await button('Новая папка').waitFor()
  await shot('start')
  const themeTrigger = page.locator('.theme-trigger')
  const themeList = page.getByRole('listbox')
  const themeOption = theme => themeList.getByRole('option', {name:theme.name, exact:true})
  const focused = locator => locator.evaluate(el => el === document.activeElement)
  const originalSize = page.viewportSize()
  await page.setViewportSize({width:680, height:400})
  await themeTrigger.press('Enter')
  await themeList.waitFor()
  assert.equal(await themeList.getByRole('option').count(), themes.length)
  assert.ok(await focused(themeOption(themes[0])))
  await page.keyboard.press('ArrowDown')
  assert.ok(await focused(themeOption(themes[1])))
  await page.keyboard.press('End')
  assert.ok(await focused(themeOption(themes.at(-1))))
  assert.ok(await themeList.evaluate(el => el.scrollTop > 0 && el.scrollHeight > el.clientHeight))
  assert.ok(await themeList.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight))
  assert.equal(await themeOption(themes[0]).getAttribute('aria-selected'), 'true')
  assert.equal(await page.locator('html').getAttribute('data-theme'), themes[0].id)
  await page.keyboard.press('Escape')
  await themeList.waitFor({state:'hidden'})
  assert.ok(await focused(themeTrigger))
  assert.equal(await page.locator('html').getAttribute('data-theme'), themes[0].id)
  await page.setViewportSize(originalSize)
  await page.emulateMedia({reducedMotion:'no-preference'})
  const sceneMotion = state => page.waitForFunction(expected => {
    const animations = document.querySelector('.theme-scene')?.getAnimations({subtree:true})
      .filter(animation => animation instanceof CSSAnimation)
    return animations?.length && animations.every(animation => animation.playState === expected)
  }, state)
  const sceneImages = (selector, count) => page.waitForFunction(({selector, count}) => {
    const images = document.querySelectorAll(selector)
    return images.length === count && [...images].every(img => img.complete && img.naturalWidth > 0)
  }, {selector, count})
  for (const theme of themes.slice(1)) {
    await themeTrigger.click()
    await themeOption(theme).click()
    await page.waitForFunction(id => document.documentElement.dataset.theme === id, theme.id)
    assert.equal(await themeTrigger.getAttribute('aria-expanded'), 'false')
    if (['black', 'sapphire', 'amethyst', 'amber'].includes(theme.id)) {
      assert.equal(await page.locator('.theme-scene, .theme-motion').count(), 0)
      assert.doesNotMatch(await page.locator('.workspace-start').evaluate(el => getComputedStyle(el).backgroundImage), /gradient|url\(/)
    }
    if (theme.id === 'club') await sceneImages('.club-stage img.club-portrait', 2)
    if (theme.id === 'titans') await sceneImages('img.titans-art', 1)
    if (['oni', 'phantom', 'allin', 'club', 'titans'].includes(theme.id)) {
      const motion = page.locator('.theme-motion')
      await sceneMotion('running')
      await motion.click()
      await sceneMotion('paused')
      await motion.click()
      await sceneMotion('running')
    }
  }
  await themeTrigger.click()
  assert.ok(await focused(themeOption(themes.at(-1))))
  await page.keyboard.press('Home')
  await page.keyboard.press('Enter')
  await themeList.waitFor({state:'hidden'})
  assert.equal(await page.locator('html').getAttribute('data-theme'), themes[0].id)
  await button('Новая папка').click()
  await page.getByLabel('Название папки').fill('Идеи')
  await button('Создать').click()
  await tool('Граф').waitFor()
  assert.doesNotMatch(await page.locator('.canvas-panel').evaluate(el => getComputedStyle(el).backgroundImage), /gradient/)
  assert.equal(await page.locator('.board-flow .react-flow__background pattern circle').count(), 1)
  await themeTrigger.click()
  await page.locator('.brand').click()
  await themeList.waitFor({state:'hidden'})
  const workspace = (await request('/workspaces')).workspaces.find(item => item.title === 'Идеи')
  const scope = '/workspaces/' + workspace.id
  const note = (name, text, x, y) => request(scope + '/nodes/import', {
    name: name + '.md', kind:'markdown', data:Buffer.from(text).toString('base64'), x, y, width:316, height:210,
  })
  const a = await note('Карта', '# Карта проекта\n\n- Маршрут вдоль берега\n- Две остановки у воды\n- Встреча на рассвете', 30, 20)
  const b = await note('Маршрут', '# Маршрут\n\n**Суббота** — начинаем от старого порта.\n\nВоскресенье оставим для прогулки по городу.', 520, 20)
  const content = () => readFile(join(workspace.root, a.path),'utf8')
  const card = item => page.locator('.board-flow .react-flow__node[data-id="'+item.id+'"]')
  const edgeWrite = () => page.waitForResponse(r => r.url().endsWith('/edges') && r.request().method()==='PUT')
  const waitWrite = async func => {
    const result = edgeWrite()
    await func()
    const response = await result
    assert.ok(response.ok(), await response.text())
  }
  await page.reload()
  await card(a).locator('.note-overview').waitFor()
  await card(b).locator('.note-overview').waitFor()
  await waitWrite(async () => {
    const from = await card(a).locator('.react-flow__handle-right').boundingBox()
    const to = await card(b).boundingBox()
    await page.mouse.move(from.x + from.width/2, from.y + from.height/2)
    await page.mouse.down()
    await page.mouse.move(to.x + 52, to.y + 75, {steps:18})
    await page.mouse.up()
  })
  assert.ok((await content()).includes('[Маршрут]('))
  const firstEdge = page.locator('.board-flow .react-flow__edge-interaction').first()
  const edgeBox = await firstEdge.boundingBox()
  await page.mouse.dblclick(edgeBox.x+edgeBox.width/2, edgeBox.y+edgeBox.height/2)
  await page.locator('#item-name').fill('Детали')
  await waitWrite(() => button('Сохранить').click())
  await page.locator('.board-flow text').filter({hasText:'Детали'}).first().waitFor()
  await card(a).getByRole('link',{name:'Маршрут'}).click()
  await page.locator('.md-editor-backlink').getByText('Карта',{exact:true}).click()
  await md.getByText('Карта проекта',{exact:false}).first().waitFor()
  await toBoard()
  const box = await card(a).boundingBox()
  await page.mouse.dblclick(box.x + 30, box.y + box.height + 80)
  await page.locator('#item-name').fill('План поездки')
  await button('Создать').click()
  await page.locator('.chat-expanded').waitFor()
  const chat = (await request(scope + '/board')).nodes.find(n=>n.kind==='chat')
  await waitWrite(async () => {
    const connectionTool = tool('Связь')
    assert.equal(await connectionTool.getAttribute('aria-keyshortcuts'), 'C')
    await connectionTool.focus()
    await page.keyboard.press('KeyC')
    await connectionTool.and(page.locator('[aria-pressed="true"]')).waitFor()
    await card(chat).click()
    await card(a).click()
  })
  assert.ok((await content()).includes('?workspace='+workspace.id+'&node='+chat.id))
  await card(a).getByRole('link',{name:'Чат · План поездки'}).click()
  await page.locator('.chat-tab').waitFor()
  await button('Разделить рабочую область').click()
  await page.locator('.workspace-divider').waitFor()
  await page.locator('.chat-tab summary').click()
  await page.locator('.chat-tab .context-source').click()
  const link = page.locator('.cm-live-note-link[data-live-note^="?workspace"]')
  await link.waitFor()
  await link.click({modifiers:['ControlOrMeta']})
  await page.locator('.chat-tab').waitFor()
  await page.locator('.chat-tab .context-add').click()
  await page.getByLabel('Поиск источников').fill('Маршрут')
  await page.getByRole('checkbox',{name:/Маршрут/}).click()
  await waitWrite(() => button('Связать').click())
  await page.locator('.chat-tab').getByText('Контекст · 2').waitFor()
  await page.locator('.chat-tab textarea').fill('Собери план прогулки.')
  await page.locator('.chat-tab .editor-send').click()
  await page.locator('.chat-tab .message.assistant').getByRole('link',{name:'Карта'}).waitFor()
  await page.locator('.chat-tab').getByRole('button', { name: 'Отправить', exact: true }).waitFor()
  await page.locator('.chat-tab').getByRole('heading', { name: 'План поездки', exact: true }).waitFor()
  const turn = JSON.parse(await readFile(log,'utf8'))
  assert.match(turn.input[0].text, /Две остановки/)
  assert.match(turn.input[0].text, /старого порта/)
  await page.locator('.toast button').click({timeout:300}).catch(()=>{})
  await shot('split')
  await page.locator('.chat-tab .message.assistant a').click()
  await md.waitFor()
  await page.reload()
  await md.waitFor()
  await page.locator('.workspace-divider').waitFor()
  await shot('document')
  await button('Объединить панели').click()
  await toBoard()
  await fitCanvas(page)
  await page.waitForTimeout(330)
  await shot('links')
  await tool('Рисовать').click()
  const drawn = page.waitForResponse(r => r.url().endsWith('/drawing') && r.request().method()==='PATCH')
  const target = await card(b).boundingBox()
  await button('Жёлтый').click()
  await button('Толщина 2').click()
  await page.mouse.move(target.x+13,target.y+39)
  await page.mouse.down()
  await page.mouse.move(target.x+42,target.y+37,{steps:8})
  await page.mouse.move(target.x+106,target.y+36,{steps:12})
  await page.mouse.up()
  assert.ok((await drawn).ok())
  await page.locator('.drawing-layer[data-count="1"]').waitFor()
  await page.mouse.move(1100,700)
  await shot('drawing')
  await page.keyboard.press('Escape')
  await tool('Граф').click()
  await page.locator('.relationship-node').first().waitFor()
  assert.equal(await page.locator('.relationship-node').count(),3)
  await shot('graph')
  await tool('Курсор').click()
  await card(chat).hover()
  await card(chat).getByLabel('Открыть чат в отдельной вкладке').click()
  await page.locator('.chat-tab summary').click()
  await waitWrite(() => button('Отключить источник «Карта»').click())
  assert.ok(!(await content()).includes('?workspace='))
  assert.ok((await content()).includes('[Маршрут]('))
  await page.goto(base + '/?workspace=' + workspace.id + '&node=' + chat.id)
  await page.locator('.chat-tab').waitFor()
  assert.equal((await request(scope+'/canvas')).edges.length,2)
  await toBoard()
  await page.locator('.drawing-layer[data-count="1"]').waitFor()
  await card(a).getByLabel('Открыть заметку').click()
  await md.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('Купить билеты')
  await button('Обсудить с Codex').click()
  await page.locator('#item-name').fill('Билеты')
  await waitWrite(() => button('Создать').click())
  await page.locator('.workspace-divider').waitFor()
  await page.locator('.chat-tab h2').filter({hasText:'Билеты'}).waitFor()
  await md.getByText('Чат · Билеты',{exact:false}).first().waitFor()
  assert.match(await content(), /Купить билеты/)
  assert.match(await content(), /Чат · Билеты/)
  await page.locator('.chat-tab').getByText('Контекст · 1').waitFor()
  await button('Объединить панели').click()
  await toBoard()
  await fitCanvas(page)
  await page.waitForTimeout(330)
  await card(b).locator('.media-node-heading').click({button:'right'})
  await page.getByRole('menuitem',{name:'Переименовать'}).click()
  await page.locator('#item-name').fill('Новый маршрут')
  await button('Сохранить').click()
  await card(a).getByRole('link',{name:'Новый маршрут'}).waitFor()
  assert.match(await content(), /Новый маршрут/)

  const plans = await request(scope + '/nodes', { kind: 'frame', title: 'Планы', x: 1030, y: 30, width: 460, height: 330 })
  const january = await request(scope + '/nodes', { kind: 'frame', title: 'Январь', parentId: plans.id, x: 36, y: 65, width: 340, height: 220 })
  const folder = name => page.locator('.board-flow .frame-heading').getByText(name, { exact: true })
  const activeFolder = name => button(`Папка «${name}»`).waitFor()
  const backButtons = name => ({
    sidebar: page.locator('#canvas-inspector').getByRole('button', { name: `Назад: ${name}`, exact: true }),
    header: page.locator('.app-header').getByRole('button', { name: `Назад: ${name}`, exact: true }),
  })
  const newChat = page.getByRole('dialog', { name: 'Новый чат', exact: true })
  async function doubleClickFolderBody(item, horizontalFraction) {
    const box = await card(item).locator('.frame').boundingBox()
    assert.ok(box, 'The folder frame must be visible')
    await page.mouse.dblclick(box.x + box.width * horizontalFraction, box.y + box.height * 0.65)
  }
  const viewport = page.locator('.board-flow .react-flow__viewport')
  await page.reload()
  await fitCanvas(page)
  await page.waitForTimeout(330)
  const camera = await viewport.evaluate(el => el.style.transform)
  const blankPoint = await page.locator('.board-flow .react-flow__pane').evaluate(pane => {
    const { left, top, width, height } = pane.getBoundingClientRect()
    const nodes = [...document.querySelectorAll('.board-flow .react-flow__node')].map(node => node.getBoundingClientRect())
    for (const [horizontal, vertical] of [[0.08, 0.08], [0.92, 0.08], [0.08, 0.85], [0.92, 0.85]]) {
      const x = left + width * horizontal
      const y = top + height * vertical
      if (document.elementFromPoint(x, y) === pane && !nodes.some(box =>
        x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)) return [x, y]
    }
    return null
  })
  assert.ok(blankPoint, 'The board must have a blank area outside its cards and folders')
  await page.mouse.dblclick(...blankPoint)
  await newChat.waitFor()
  assert.equal(await newChat.locator('p').textContent(), 'Корень папки')
  await newChat.getByRole('button', { name: 'Отмена', exact: true }).click()

  await doubleClickFolderBody(plans, 0.9)
  await activeFolder('Планы')
  assert.equal(await newChat.count(), 0)
  await backButtons('Идеи').sidebar.waitFor()
  await backButtons('Идеи').header.waitFor()
  await page.reload()
  await backButtons('Идеи').header.waitFor()
  await folder('Январь').dblclick()
  await activeFolder('Январь')
  await backButtons('Планы').header.waitFor()
  await backButtons('Планы').sidebar.click()
  await activeFolder('Планы')
  await folder('Январь').waitFor()
  await backButtons('Идеи').header.click()
  await activeFolder('Идеи')
  await card(a).locator('.note-overview').waitFor()
  await page.getByRole('tab', { name: 'Билеты', exact: true }).waitFor()
  assert.equal(await viewport.evaluate(el => el.style.transform), camera)
  assert.equal(await page.getByRole('button', { name: /^Назад: / }).count(), 0)

  await doubleClickFolderBody(january, 0.5)
  await activeFolder('Январь')
  assert.equal(await newChat.count(), 0)
  await backButtons('Идеи').sidebar.click()
  await activeFolder('Идеи')

  await button('Новая вкладка').click()
  await button('Новый чат').click()
  const [createdChat] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith(scope + '/nodes') && response.request().method() === 'POST'),
    button('Создать').click(),
  ])
  const autoChat = await createdChat.json()
  assert.ok(createdChat.ok(), JSON.stringify(autoChat))
  const autoTab = page.locator(`.chat-tab[data-chat-id="${autoChat.id}"]`)
  const chatHeading = title => autoTab.getByRole('heading', { name: title, exact: true })
  const readAutoChat = async () => (await request(scope + '/board')).nodes.find(node => node.id === autoChat.id)
  const renameButton = container => container.getByRole('button', { name: 'Переименовать чат', exact: true })
  async function renameChat(container, from, to) {
    await renameButton(container).click()
    const input = page.locator('#item-name')
    assert.equal(await input.inputValue(), from)
    await input.fill(to)
    await button('Сохранить').click()
    await input.waitFor({ state: 'detached' })
  }

  await autoTab.locator('.context-add').click()
  await page.getByLabel('Поиск источников').fill('Карта')
  await page.getByRole('checkbox', { name: /Карта/ }).click()
  await waitWrite(() => button('Связать').click())
  await autoTab.getByText('Контекст · 1').waitFor()
  const firstRequest = 'Помоги разобраться, как организовать нашу прогулку в субботу.'
  await autoTab.locator('textarea').fill(firstRequest)
  await autoTab.getByRole('button', { name: 'Отправить', exact: true }).click()
  await chatHeading(generatedTitle).waitFor()
  await autoTab.getByRole('button', { name: 'Отправить', exact: true }).waitFor()
  const named = await readAutoChat()
  assert.equal(named.title, generatedTitle)
  const titleTurnText = await readFile(titleTurnLog, 'utf8')
  const titleTurn = JSON.parse(titleTurnText)
  assert.notEqual(titleTurn.threadId, named.threadId)
  assert.equal(titleTurn.input.length, 1)
  assert.deepEqual(JSON.parse(titleTurn.input[0].text), { firstRequest, sourceTitles: ['Карта'] })

  const tabTitle = 'Субботняя прогулка'
  const cardTitle = 'Маршрут субботней прогулки'
  await renameChat(autoTab, generatedTitle, tabTitle)
  await chatHeading(tabTitle).waitFor()
  await autoTab.getByRole('button', { name: 'Показать карточку на канвасе', exact: true }).click()
  await renameButton(card(autoChat)).focus()
  await renameChat(card(autoChat), tabTitle, cardTitle)
  assert.equal(await card(autoChat).locator('[data-canvas-title]').textContent(), cardTitle)
  await page.getByRole('tab', { name: cardTitle, exact: true }).click()
  await page.reload()
  await chatHeading(cardTitle).waitFor()
  await autoTab.locator('textarea').fill('Уточни, сколько времени займёт маршрут.')
  await autoTab.getByRole('button', { name: 'Отправить', exact: true }).click()
  await autoTab.locator('.message.assistant').nth(1).waitFor()
  await autoTab.getByRole('button', { name: 'Отправить', exact: true }).waitFor()
  assert.equal((await readAutoChat()).title, cardTitle)
  assert.equal(await readFile(titleTurnLog, 'utf8'), titleTurnText)
  const names = (await readFile(namesLog, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(names.filter(item => item.threadId === named.threadId).map(item => item.name), [generatedTitle, tabTitle, cardTitle])

  const markdownFiles = async () => (await readdir(workspace.root)).filter(name => name.endsWith('.md')).sort()
  assert.deepEqual(await markdownFiles(), ['Карта.md', 'Новый маршрут.md'])
  const [exported] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith(`/chat/${autoChat.id}/export`) && response.request().method() === 'POST'),
    autoTab.getByRole('button', { name: 'Сохранить переписку в .md', exact: true }).click(),
  ])
  assert.equal(exported.status(), 201)
  const { path: transcript } = await exported.json()
  const savedText = await readFile(join(workspace.root, transcript), 'utf8')
  assert.ok(savedText.includes(firstRequest) && savedText.includes('Уточни, сколько времени займёт маршрут.'))
  assert.doesNotMatch(savedText, /Connected canvas sources/u)
  assert.deepEqual(await markdownFiles(), ['Карта.md', 'Новый маршрут.md', transcript].sort())
  await chatHeading(cardTitle).waitFor()

  await page.locator('.workspace-switcher-trigger').click()
  await button('Закрыть папку').click()
  await page.locator('.workspace-start').waitFor()
  await button('Новая папка').click()
  await page.getByLabel('Название папки').fill('Путешествия')
  await button('Создать').click()
  await button('Создать пример').click()
  await page.locator('.chat-inline').waitFor()
  await page.locator('.note-overview a').filter({hasText:'Что взять'}).waitFor()
  assert.equal(await page.locator('.board-flow .react-flow__edge').count(),4)
  await page.mouse.move(20,760)
  await page.waitForTimeout(380)
  await shot('example')
  await tool('Граф').click()
  await page.locator('.relationship-node').first().waitFor()
  await page.waitForTimeout(360)
  await shot('example-graph')
  assert.deepEqual(errors, [])
  console.log('Themes, workspace creation, backlinks, tabs, splits, Codex chat history, explicit Markdown export, chat titles, graph and folder navigation passed')
} catch(error) {
  if (page) {
    await page.screenshot({path:join(tmpdir(), 'orbiwise-failure.png')}).catch(()=>{})
    console.error(await page.locator('body').innerText().catch(()=>{}))
  }
  throw error
} finally {
  await browser?.close()
  server.kill()
  await rm(tmp, {recursive:true, force:true})
}
