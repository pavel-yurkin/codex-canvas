import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { collectMarkdownLinks } from '../server/markdown-links.js'
import { createNoteLinkIndex, extractNoteLinks } from '../src/note-links.js'
import { notePreview } from '../src/note-preview.js'
import { tryFileSymlink } from './fs-fixtures.js'

const note = (id, path, title = id) => ({ id, kind: 'markdown', path, title })

function workspace(t, nodes) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orbis-links-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return { root, scan: () => collectMarkdownLinks({ get: () => ({ root, nodes }) }, []) }
}

test('reindexing observes same-size edits with identical mtime, invalid UTF-8 and symlink replacements', async t => {
  const { root, scan } = workspace(t, [note('source', 'source.md'), note('a', 'a.md'), note('b', 'b.md')])
  const file = join(root, 'source.md')
  writeFileSync(join(root, 'a.md'), 'First')
  writeFileSync(join(root, 'b.md'), 'Second')
  for (const id of ['a', 'b']) {
    writeFileSync(file, '# ' + id + '\n\n[[' + id + ']]')
    utimesSync(file, 1700000000, 1700000000)
    const result = await scan()
    assert.equal(result.documents.find(document => document.id === 'source').heading, id)
    assert.deepEqual(result.edges.map(edge => edge.target), [id])
    assert.deepEqual(await scan(), result)
  }
  writeFileSync(file, Buffer.from([0xff]))
  assert.deepEqual((await scan()).documents.map(document => document.id), ['a', 'b'])
  unlinkSync(file)
  if (tryFileSymlink(t, join(root, 'a.md'), file)) {
    assert.deepEqual((await scan()).documents.map(document => document.id), ['a', 'b'])
  }
})

test('reuse of parsed text still resolves links per folder against current notes and archived summaries', async t => {
  const nodes = [
    note('left', 'left/note.md'),
    { id: 'right', kind: 'chat', title: 'Archived', archived: true, path: 'right/raw.md', artifactPath: 'right/note.md' },
    note('one', 'left/link.md'), note('two', 'right/link.md'),
  ]
  const { root, scan } = workspace(t, nodes)
  for (const folder of ['left', 'right']) {
    mkdirSync(join(root, folder))
    writeFileSync(join(root, folder, 'note.md'), 'Heading\n======\n\n[[link]]')
    writeFileSync(join(root, folder, 'link.md'), 'Target')
  }
  writeFileSync(join(root, 'right/raw.md'), '# Transcript\n\n[[link]]')
  const result = await scan()
  assert.equal(result.documents.length, 4)
  assert.equal(result.documents.find(item => item.id === 'left').heading, 'Heading')
  assert.ok(!('heading' in result.documents.find(item => item.id === 'right')))
  const pairs = ({ edges }) => edges.map(edge => [edge.source, edge.target])
  assert.deepEqual(pairs(result), [['left', 'one'], ['right', 'two']])
  unlinkSync(join(root, 'left/link.md'))
  assert.deepEqual(pairs(await scan()), [['left', 'two'], ['right', 'two']])
  nodes[3].id = 'replaced'
  assert.deepEqual(pairs(await scan()), [['left', 'replaced'], ['right', 'replaced']])
})

test('headings and links ignore code, images and nested headings', () => {
  const prefix = '## Smaller\n\n> # Nested\n\n```\n# Code [[No]]\n```\n\n'
  const suffix = '\n\n# Next\n\n[[A|Alias]] ![image](No.md) `[[No]]` [URL](https://example.org/no.md)'
  const markdown = prefix + '# **Title** and [link](B.md)' + suffix
  assert.deepEqual(notePreview(markdown), { heading: 'Title and link', markdown: prefix + suffix })
  assert.deepEqual(extractNoteLinks(markdown), ['B.md', 'A'])
  assert.deepEqual(notePreview('Setext\n=\n\nText'), { heading: 'Setext', markdown: '\n\nText' })
  for (const value of ['Plain text', null, '']) assert.deepEqual(notePreview(value), { heading: '', markdown: value })
})

test('completion ranks local notes before title prefixes and resolves duplicate filenames unambiguously', () => {
  const source = 'one/current.md'
  const index = createNoteLinkIndex([
    note('self', source, 'Отчёт'), note('prefix', 'two/a.md', 'Отчёт за год'),
    note('path', 'two/отчёт.md', 'Анализ'), note('local', 'one/a.md', 'Мой отчёт'),
    note('first', 'one/title.md', 'Отчёт по региону'),
  ])
  const options = index.suggest(source, encodeURIComponent('ОТЧЁТ'))
  assert.deepEqual(options.map(item => item.id), ['first', 'local', 'prefix', 'path'])
  for (const { id, reference } of options) assert.equal(index.resolve(reference, source).id, id)
  assert.deepEqual(index.suggest('two/a.md', 'отчёт').map(item => item.id), ['path', 'self', 'first', 'local'])
  assert.deepEqual(index.suggest(source, 'отчёт'), options)
})

test('completion keeps the first 40 titles in stable order within the best rank', () => {
  const docs = Array.from({ length: 60 }, (_, i) => note(String(i), 'folder/' + i + '.md', 'Same'))
  const index = createNoteLinkIndex([note('other', 'elsewhere.md', 'AAA'), ...docs])
  assert.deepEqual(index.suggest(docs[0].path).map(item => item.id), docs.slice(1, 41).map(item => item.id))
})
