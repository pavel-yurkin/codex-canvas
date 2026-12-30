// Production UI + real HTTP storage, with only the external CLI replaced.
import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, writeFile, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium, webkit } from 'playwright-core'

const tmp = await realpath(await mkdtemp(join(tmpdir(), 'orbiwise-ui-')))
const cli = join(tmp, 'mock.mjs')
const log = join(tmp, 'turn.json')
const fixture = `#!/usr/bin/env node
import { createInterface } from 'node:readline'
import { writeFileSync } from 'node:fs'
const send = value => console.log(JSON.stringify(value))
for await (const line of createInterface({input:process.stdin})) {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) continue
  let result = {data:[]}
  if (method === 'thread/start') result = { thread: { id: 'temporary-thread' } }
  if (method === 'turn/start') {
    writeFileSync(process.env.TEST_LOG, JSON.stringify(params))
    result = { turn: { id: 'sample-turn' } }
  }
  send({ id, result })
  if (method === 'turn/start') send({ method:'turn/completed', params:{threadId:params.threadId,
    turn:{ ...result.turn, status:'completed', items:[{type:'agentMessage', id:'reply', text:'Готово. См. [[Карта]].'}] }} })
}
`
await writeFile(cli, fixture, { mode: 0o700 })
const server = spawn(process.execPath, ['server/index.js'], {
  env: { ...process.env, PORT: '0', CODEX_HOME: tmp, TEST_LOG: log, CANVAS_CODEX_BIN: cli,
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
  for (const [i, id] of ['taiga','black','cat','aurora','synth','matrix','anime'].entries()) {
    await page.getByRole('radio').nth(i).click()
    await page.waitForFunction(t => document.documentElement.dataset.theme === t, id)
  }
  await page.getByRole('radio').first().click()
  await button('Новая папка').click()
  await page.getByLabel('Название папки').fill('Идеи')
  await button('Создать').click()
  await tool('Граф').waitFor()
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
  await tool('Чат').click()
  await page.mouse.click(box.x + 30, box.y + box.height + 80)
  await page.locator('#item-name').fill('План поездки')
  await button('Создать').click()
  await page.locator('.chat-expanded').waitFor()
  const chat = (await request(scope + '/board')).nodes.find(n=>n.kind==='chat')
  await waitWrite(async () => {
    await tool('Связь').click()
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
  await button('Показать всю доску').click()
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
  await button('Показать всю доску').click()
  await page.waitForTimeout(330)
  await card(b).locator('.media-node-heading').click({button:'right'})
  await page.getByRole('menuitem',{name:'Переименовать'}).click()
  await page.locator('#item-name').fill('Новый маршрут')
  await button('Сохранить').click()
  await card(a).getByRole('link',{name:'Новый маршрут'}).waitFor()
  assert.match(await content(), /Новый маршрут/)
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
  console.log('Themes, workspace creation, drag-to-card, backlinks, reverse chat link, tabs, splits, context picker, CLI turn, graph, unlink, reload and export passed')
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
