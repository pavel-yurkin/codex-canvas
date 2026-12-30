import test from 'node:test'
import assert from 'node:assert/strict'
import { boardConnection, changedSources, chatReference, linkedFile, isBoardLink } from '../src/connections.js'

const items = [
  { id: 'm', kind: 'markdown', x: 0, y: 0, width: 140, height: 100 },
  { id: 'n', kind: 'markdown', x: 350, y: 0, width: 140, height: 100 },
  { id: 'c', kind: 'chat', x: 20, y: 240, width: 140, height: 100 },
  { id: 'f', kind: 'file', path: 'Images/Лист 1.csv', x: 380, y: 220, width: 130, height: 50 },
  { id: 'h', kind: 'markdown', hidden: true },
  { id: 'w', kind: 'workspace' },
]
const nodes = new Map(items.map(item => [item.id, item]))
const connect = (edge, saved) => boardConnection(edge, nodes, node => node, saved)

test('chat context has the same direction from either end and uses the selected handles', () => {
  assert.deepEqual(connect({source:'c',target:'m'}), connect({source:'m',target:'c'}))
  assert.deepEqual(connect({source:'c',target:'f',sourceHandle:'left',targetHandle:'top'}),
    {source:'f',target:'c',sourceHandle:'top',targetHandle:'left'})
  assert.deepEqual(connect({source:'f',target:'m'}), connect({source:'m',target:'f'}))
  for (const id of ['m', 'h', 'w', 'missing']) assert.equal(connect({source:'m',target:id}), null)
})

test('links avoid an occupied side and only changed notes are flushed', () => {
  const first = {id:'1', ...connect({source:'m',target:'n'})}
  const second = {id:'2', ...connect({source:'n',target:'c'},[first])}
  assert.equal(first.targetHandle, 'left')
  assert.equal(second.sourceHandle, 'bottom')
  assert.deepEqual([...changedSources([first], [{ ...first, color:'4' }, second], nodes)], ['n'])
  assert.deepEqual([...changedSources([first], [{ ...second, id:'1' }], nodes)], ['m','n'])
  assert.deepEqual([...changedSources([{id:'3',source:'c',target:'m'}], [], nodes)], ['m'])
})

test('workspace targets stay on-board and resolve encoded paths within their folder', () => {
  assert.equal(linkedFile('../Images/Лист%201.csv', 'Plans/A.md', items).id, 'f')
  assert.equal(linkedFile('../Images/Лист%201.csv', 'A.md', items), null)
  for (const value of ['file:///private.txt', '//other', 'javascript:alert()', '#section', '?scope=other']) {
    assert.equal(isBoardLink(value), false)
  }
  assert.deepEqual(chatReference('?workspace=a&node=b'), { workspace:'a',id:'b' })
  assert.equal(chatReference('?workspace=a&node=../b'), null)
})
