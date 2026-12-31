import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { chatPreviewText, hasChatVisualization, remarkChatMarkup, stripChatControls } from '../src/chat-markup.js'

function parse(source, assistant = true, streaming = false) {
  const formulas = []
  const previews = []
  const html = renderToStaticMarkup(createElement(Markdown, {
    remarkPlugins: [remarkGfm, [remarkChatMarkup, { source, assistant, chatId: 'test-chat', streaming }]],
    components: {
      'orbis-formula': ({ formula, display }) => {
        formulas.push({ formula, display })
        return 'math'
      },
      'orbis-visualization': ({ path, streaming, chatId }) => {
        previews.push({ path, streaming, chatId })
        return 'chart'
      },
    },
  }, source))
  return { formulas, previews, html }
}

const file = '/example/Графики/числа & пары_1.html'
const marker = '\uE200visualize\uE202' + JSON.stringify({ path: file, mode: 'wide' }) + '\uE201'

test('chat messages preserve TeX through Markdown escapes, emphasis and line breaks', () => {
  const expression = String.raw`\mathrm{SD}(\bar X)=\frac{\sigma}{\sqrt n}.`
  const { formulas, html } = parse(String.raw`🎲 **Вероятность** \(1/36\), среднее \(\mu\).

\[
${expression}
\]

- Выражение **\(x_1 + x_2\)** и [ссылка](https://example.org)
`.replaceAll('\n', '\r\n'))
  assert.deepEqual(formulas, [
    { formula: '1/36', display: false }, { formula: '\\mu', display: false },
    { formula: expression, display: true }, { formula: 'x_1 + x_2', display: false },
  ])
  assert.match(html, /<strong>math<\/strong>/)
  assert.ok(html.includes('href="https://example.org"'))
})

test('complete highlights preserve nested formatting while partial tags and code stay literal', () => {
  const complete = String.raw`<mark>**Коротко**: \(x\).</mark>`
  const { formulas, html } = parse(complete, true, true)
  assert.deepEqual(formulas, [{ formula: 'x', display: false }])
  assert.match(html, /<mark><strong>Коротко<\/strong>: math\.<\/mark>/)
  assert.match(parse('<mark>незакончено', true, true).html, /&lt;mark&gt;незакончено/)
  assert.match(parse('`<mark>пример</mark>`').html, /<code>&lt;mark&gt;пример&lt;\/mark&gt;<\/code>/)
})

test('plain chat previews drop highlight tags even when the preview was truncated', () => {
  assert.equal(chatPreviewText('<mark>**Сводка**</mark> по задаче'), '**Сводка** по задаче')
  assert.equal(chatPreviewText('<mark>Обрезанный ответ…'), 'Обрезанный ответ…')
  assert.equal(chatPreviewText('<mark>График</mark> ' + marker), 'График Визуализация · числа & пары_1.html')
})

test('plain chat previews keep literal code, escaped tags and other HTML', () => {
  const fenced = '```html\n<mark>пример</mark>\n```'
  const literal = 'Код `<mark>пример</mark>` и ' + String.raw`\<mark>текст\</mark>` + '\n\n' + fenced
  assert.equal(chatPreviewText(literal), literal)
  assert.equal(chatPreviewText('<small>Текст</small>'), '<small>Текст</small>')
})

const browserControl = String.raw`::browser-complete{title="Открыл страницу \"Таблица\""}`

test('standalone browser completion controls disappear from assistant text and previews', () => {
  const following = String.raw`<mark>Дальше</mark> \(x\).`
  const text = `Готово.\r\n  ${browserControl}\r\n\r\n${following}`
  assert.equal(stripChatControls(text), `Готово.\r\n\r\n${following}`)
  assert.equal(chatPreviewText(`${browserControl}\n\n<mark>Результат</mark>`), 'Результат')
  assert.equal(chatPreviewText(`${browserControl}\n\n    <mark>Код</mark>`), '<mark>Код</mark>')
  assert.equal(chatPreviewText(browserControl, { assistant: false }), browserControl)
  assert.equal(stripChatControls(`${browserControl}\n${browserControl}`), '')
})

test('Codex completion controls stay literal in examples, code and other Markdown blocks', () => {
  const samples = [
    '```text\n' + browserControl + '\n```',
    '`Пример\n' + browserControl + '\nконец`',
    '    ' + browserControl,
    '- Пример\n  ' + browserControl,
    '> Цитата\n' + browserControl,
    '\\' + browserControl,
    'Пример ' + browserControl,
    browserControl + ' с пояснением',
    '::other-complete{title="Другая запись"}',
  ]
  for (const sample of samples) assert.equal(stripChatControls(sample), sample)
})

test('an unfinished browser completion control is hidden while streaming', () => {
  for (let count = 2; count < browserControl.length; count++) {
    const text = 'Сообщение\n' + browserControl.slice(0, count)
    assert.equal(stripChatControls(text, true), 'Сообщение\n')
    assert.equal(chatPreviewText(text, { streaming: true }), 'Сообщение')
    assert.equal(stripChatControls(text), text)
  }
  const code = '```text\n' + browserControl.slice(0, -1)
  assert.equal(stripChatControls(code, true), code)
})

test('formulas in tables and quotes keep Markdown structure and omit quote prefixes', () => {
  const { formulas, html } = parse(String.raw`| Параметр | Значение |
|---|---|
| $n$ | \(\sigma\) |

> $$
> \frac{1}{n}
> $$`)
  assert.match(html, /<table>/)
  assert.deepEqual(formulas, [
    { formula: 'n', display: false }, { formula: '\\sigma', display: false },
    { formula: '\\frac{1}{n}', display: true },
  ])
})

test('code, prices, plain parentheses and unmatched delimiters stay plain', () => {
  const sample = String.raw`\(\mu\) $x$ ` + marker
  const { formulas, previews, html } = parse([
    '`' + sample + '`', '', '```tex', sample, '```', '',
    String.raw`Цена $10–$20, от $50 до $60. (n) и (1, 1). \\(literal\\) \(незакончено`,
  ].join('\n'))
  assert.deepEqual(formulas, [])
  assert.deepEqual(previews, [])
  assert.equal(html.split('visualize').length, 3)
  assert.ok(html.includes('$10–$20'))
})

test('complete Codex visualizations retain the exact path only for assistant replies', () => {
  const source = 'Текст\n' + marker + '\n\n### Продолжение'
  const { html, previews } = parse(source)
  assert.deepEqual(previews, [{ path: file, streaming: false, chatId: 'test-chat' }])
  assert.equal(parse(source, true, true).previews[0].streaming, true)
  assert.match(html, /<h3>Продолжение<\/h3>/)
  assert.doesNotMatch(html, /example|visualize/)
  assert.equal(chatPreviewText(marker), 'Визуализация · числа & пары_1.html')
  assert.deepEqual(parse(source, false).previews, [])
  assert.equal(hasChatVisualization(source, file), true)
  assert.equal(hasChatVisualization(source, file.split('/').pop()), false)
  assert.equal(hasChatVisualization('[' + file + '](' + file + ')', file), false)
})

test('streamed, malformed and non-HTML references cannot open a preview', () => {
  const partial = marker.slice(0, -1)
  const malformed = marker.replace('{', 'bad')
  const invalid = marker.replace('html', 'md')
  for (const source of [partial, malformed, invalid]) {
    const { html, previews } = parse(source, true, source === partial)
    assert.deepEqual(previews, [{ path: '', streaming: source === partial, chatId: 'test-chat' }])
    assert.doesNotMatch(html + chatPreviewText(source), /example|visualize/)
    assert.equal(hasChatVisualization(source, file), false)
  }
  assert.equal(hasChatVisualization(partial + '\n' + marker, file), true)
})
