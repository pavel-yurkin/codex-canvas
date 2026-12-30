import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chatTitleInput, cleanGeneratedTitle, fallbackChatTitle, needsChatTitle } from './chat-title.js'

test('automatic titles can replace a legacy placeholder but never a manual title', () => {
  const shortcut = { title: '6.3 Astra Ultra 2', runDefaults: { model: 'gpt-6.3-astra', effort: 'ultra' } }
  assert.equal(needsChatTitle(shortcut), true)
  assert.equal(needsChatTitle({ ...shortcut, autoTitle: false }), false)
  assert.equal(needsChatTitle({ ...shortcut, title: 'Ревью баланса' }), false)
  assert.equal(needsChatTitle({ ...shortcut, imported: true }), false)
  assert.equal(needsChatTitle({ title: 'Новый чат' }), true)
  assert.equal(needsChatTitle({ title: 'Обсудить · Карта', autoTitle: true }), true)
})

test('title prompts and fallbacks stay short and work with attachment-only chats', () => {
  const input = chatTitleInput('Настройка генерации. '.repeat(200), Array(10).fill('Карта'), false)
  assert.equal(Array.from(input.firstRequest).length, 2400)
  assert.equal(input.sourceTitles.length, 6)
  assert.ok(Array.from(fallbackChatTitle(input)).length <= 72)
  assert.equal(fallbackChatTitle(chatTitleInput('', ['Карта'], true)), 'Карта')
  assert.equal(fallbackChatTitle(chatTitleInput('', [], true)), 'Чат по изображению')
  assert.equal(cleanGeneratedTitle('**Разбор карты**'), 'Разбор карты')
  assert.equal(cleanGeneratedTitle('—'), '')
})
