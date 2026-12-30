import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { serveBuild } from './static-files.js'
import { tryFileSymlink } from '../tests/fs-fixtures.js'

const movie = '/assets/movie-BduDQ_Bu.mp4'
const clip = Buffer.from('0123456789')
const immutable = 'public, max-age=31536000, immutable'

async function fixture(t) {
  const temp = await mkdtemp(join(tmpdir(), 'orbiwise-static-'))
  const root = join(temp, 'dist')
  const server = createServer(async (req, res) => {
    try {
      await serveBuild(req, res, new URL(req.url, 'http://localhost').pathname, root)
    } catch (error) {
      if (!res.headersSent) res.writeHead(error.status ?? 500)
      res.end()
    }
  })
  t.after(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await rm(temp, { recursive: true, force: true })
  })
  await mkdir(join(root, 'assets'), { recursive: true })
  await writeFile(join(root, movie), clip)
  await writeFile(join(root, 'index.html'), '<html></html>')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  return { root, temp, get: (path, range, method = 'GET') => fetch(base + path, { method, headers: range ? { range } : {} }) }
}

test('MP4 streams have the correct type, length, byte offsets and body-free HEAD responses', async t => {
  const { get } = await fixture(t)
  for (const [range, start, end] of [[undefined, 0, 9], ['bytes=0-1', 0, 1], ['bytes=4-', 4, 9],
    ['bytes=8-99', 8, 9], ['bytes=-3', 7, 9], ['bytes=-50', 0, 9]]) {
    for (const method of ['GET', 'HEAD']) {
      const result = await get(movie, range, method)
      assert.equal(result.status, range ? 206 : 200)
      assert.equal(result.headers.get('content-type'), 'video/mp4')
      assert.equal(result.headers.get('content-length'), String(end - start + 1))
      assert.equal(result.headers.get('content-range'), range ? 'bytes ' + start + '-' + end + '/10' : null)
      assert.equal(result.headers.get('accept-ranges'), 'bytes')
      assert.equal(result.headers.get('cache-control'), immutable)
      assert.deepEqual(Buffer.from(await result.arrayBuffer()), method === 'HEAD' ? Buffer.alloc(0) : clip.subarray(start, end + 1))
    }
  }
})

test('Unusable MP4 ranges return 416 with the full size and no data', async t => {
  const { get, root } = await fixture(t)
  await writeFile(join(root, 'empty.mp4'), '')
  for (const method of ['GET', 'HEAD']) {
    for (const [path, range] of [[movie, 'bytes=10-'], [movie, 'bytes=-0'], [movie, 'bytes=8-3'], ['/empty.mp4', 'bytes=0-']]) {
      const result = await get(path, range, method)
      assert.equal(result.status, 416)
      assert.equal(result.headers.get('content-range'), path === movie ? 'bytes */10' : 'bytes */0')
      assert.equal(result.headers.get('cache-control'), 'no-store')
      assert.equal(await result.text(), '')
    }
  }
})

test('Only Vite-hashed assets are immutable and static delivery stays inside the build', async t => {
  const { get, root, temp } = await fixture(t)
  for (const [name, cache] of [
    ['assets/app-AbCd_12-.js', immutable], ['assets/flow-BnuhLJ6X.css', immutable], ['assets/font-BnuhLJ6X.woff2', immutable],
    ['assets/app.js', 'no-store'], ['assets/app-v1.js', 'no-store'], ['app-BnuhLJ6X.js', 'no-store'],
    ['assets/meta-BnuhLJ6X.json', 'no-store'], ['assets/page-BnuhLJ6X.html', 'no-store'],
  ]) {
    await writeFile(join(root, name), 'content')
    const result = await get('/' + name + '?v=1', 'bytes=0-1')
    assert.equal(result.status, 200)
    assert.equal(result.headers.get('cache-control'), cache)
    assert.equal(result.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(await result.text(), 'content')
  }
  const page = await get('/')
  assert.equal(page.headers.get('cache-control'), 'no-store')
  assert.match(page.headers.get('content-type'), /^text\/html/u)
  assert.equal(await page.text(), '<html></html>')
  await writeFile(join(temp, 'outside.txt'), 'outside')
  if (tryFileSymlink(t, join(temp, 'outside.txt'), join(root, 'link'))) {
    assert.equal((await get('/link')).status, 404)
  }
  await symlink(temp, join(root, 'linked'), 'junction')
  for (const path of ['/assets', '/missing', '/..%2foutside.txt', '/linked/outside.txt', '/bad%', '/a%00']) {
    assert.equal((await get(path)).status, 404, path)
  }
  assert.equal((await get(movie, undefined, 'POST')).status, 405)
})
