import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chatChanges } from '../src/workspace-session.js'

test('typing in a composer leaves files, run options and unrelated drafts untouched', () => {
  const files = [new File(['test'], 'image.png', { type: 'image/png' })]
  const previous = {
    chatDrafts: { first: 'one', second: 'two' },
    chatFiles: { first: files },
    runOptions: { second: { model: 'test' } },
  }
  assert.deepEqual(chatChanges(previous, { ...previous }), [])
  assert.deepEqual(chatChanges(previous, {
    ...previous, chatDrafts: { first: 'one!', second: 'two' }, chatFiles: { first: files },
  }), [{ field: 'chatDrafts', chatId: 'first', value: 'one!' }])
})

test('sending a message removes its durable text and attachments and keeps independent changes', () => {
  const previous = { chatDrafts: { a: 'send' }, chatFiles: { a: ['image'] } }
  const runOptions = { effort: 'low' }
  const current = { chatDrafts: {}, chatFiles: { a: [] }, runOptions: { b: runOptions } }
  assert.deepEqual(chatChanges(previous, current), [
    { field: 'chatDrafts', chatId: 'a', value: undefined },
    { field: 'chatFiles', chatId: 'a', value: undefined },
    { field: 'runOptions', chatId: 'b', value: runOptions },
  ])
})

test('migration includes only persisted chat fields', () => {
  const snapshot = {
    tabs: { ratio: 67 }, markdown: [['a', 'text']],
    chatDrafts: { x: 'hello' }, chatFiles: { y: ['photo'] }, runOptions: { x: { model: 'test' } },
  }
  assert.deepEqual(chatChanges(null, snapshot), [
    { field: 'chatDrafts', chatId: 'x', value: 'hello' },
    { field: 'chatFiles', chatId: 'y', value: ['photo'] },
    { field: 'runOptions', chatId: 'x', value: { model: 'test' } },
  ])
})

test('queuing and clearing a follow-up are independent of drafts and other chats', () => {
  const first = [{ id: 'm1', text: 'first', files: [] }]
  const second = [{ id: 'm2', text: 'second', files: [] }]
  const previous = { chatDrafts: { a: 'draft' }, chatQueues: { a: first } }
  const current = { ...previous, chatQueues: { a: first, b: second } }
  assert.deepEqual(chatChanges(previous, current), [{ field: 'chatQueues', chatId: 'b', value: second }])
  assert.deepEqual(chatChanges(current, { ...current, chatQueues: { a: [], b: second } }), [
    { field: 'chatQueues', chatId: 'a', value: undefined },
  ])
})
