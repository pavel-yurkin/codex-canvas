import assert from 'node:assert/strict'
import { folderGraphLayout, graphPositions } from '../src/graph-layout.js'
import { routeGraphEdges } from '../src/graph-routing.js'

// Keep layout outside the timed section, as when dragging an existing graph.
const count = 2000
const edges = []
let seed = 42
const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32
for (let i = 1; i < count; i++) {
  edges.push({ id: 'chain' + i, source: 'n' + (i - 1), target: 'n' + i })
  if (i > 4 && random() < 0.5) {
    edges.push({ id: 'link' + i, source: 'n' + Math.floor(random() * (i - 1)), target: 'n' + i })
  }
}

console.log(`${count} cards, ${edges.length} connections (routing only, median of 7 runs)`)
for (const folderSize of [0, count, 20]) {
  const folders = Array.from({ length: folderSize ? count / folderSize : 0 }, (_, i) =>
    ({ id: 'f' + i, title: 'Folder ' + i, kind: 'frame' }))
  const cards = Array.from({ length: count }, (_, i) =>
    ({ id: 'n' + i, kind: 'markdown', parentId: folderSize ? folders[Math.floor(i / folderSize)].id : null }))
  const { positions, groups } = folderSize
    ? folderGraphLayout([...folders, ...cards], edges)
    : { positions: graphPositions(cards, edges), groups: [] }
  const placed = cards.map(({ id, parentId }) => {
    const { x, y } = positions.get(id)
    return { id, parentId, x: x - 60, y: y - 14, width: 120, height: 48 }
  })
  const reference = routeGraphEdges(placed, groups, edges, 14)
  assert.equal(reference.size, edges.length)
  const times = []
  for (let i = 0; i < 7; i++) {
    const start = performance.now()
    const routes = routeGraphEdges(placed, groups, edges, 14)
    times.push(performance.now() - start)
    assert.deepEqual(routes, reference)
  }
  const median = times.sort((a, b) => a - b)[3]
  const label = folderSize ? `${folders.length} folder(s)` : 'Ungrouped'
  const detours = [...reference.values()].filter(path => path.length > 2).length
  console.log(`${label}  ${median.toFixed(2)} ms  (${detours} detours)`)
}
