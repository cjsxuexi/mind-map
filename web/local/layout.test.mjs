import test from 'node:test'
import assert from 'node:assert/strict'
import { readView } from './view.ts'
import { indexMap } from './model.mjs'
import { topology, layout } from './layout.ts'

const node = (uid, role, children = []) => ({
  data: { uid, role, text: '同名节点' },
  children
})
const doc = {
  root: node('root', 'overview', [
    node('g', 'group', [
      node('a', 'topic'),
      node('b', 'topic'),
      node('c', 'topic')
    ]),
    node('h', 'group', [
      node('d', 'topic'),
      node('e', 'topic'),
      node('f', 'topic')
    ])
  ])
}
const edges = [
  { from: 'a', to: 'b', kind: '-->', label: 'TCP' },
  { from: 'a', to: 'b', kind: '-->', label: 'HTTP' },
  { from: 'c', to: 'b', kind: '-.->' },
  { from: 'd', to: 'e', kind: '<-->' }
]
test('ownership, endpoints and parallel links remain distinct by UID', () => {
  const { nodes, groups, links } = topology(indexMap(doc), edges)
  assert.deepEqual([...groups.keys()], ['g', 'h'])
  assert.equal(nodes.size, 6)
  assert.equal(nodes.get('f').group, 'h')
  assert.equal(nodes.get('f').neighbors.size, 0)
  assert.deepEqual(
    [...nodes.get('b').neighbors].map(p => p.uid),
    ['a', 'c']
  )
  assert.deepEqual(
    links.map(l => l.edge),
    edges
  )
  assert.notEqual(links[0].bend, links[1].bend)
})
test('layout keeps independent components and isolated nodes visible without changing the file', () => {
  const before = JSON.stringify([doc, edges])
  const { nodes } = topology(indexMap(doc), edges)
  const positions = () => [...nodes.values()].map(p => [p.x, p.y])
  layout(nodes, 1040, 560)
  const first = positions()
  for (const [x, y] of first) assert.ok(x > 0 && y > 0 && x < 1040 && y < 560)
  assert.equal(new Set(first.map(String)).size, nodes.size)
  layout(nodes, 660, 1040)
  layout(nodes, 1040, 560)
  assert.deepEqual(positions(), first)
  assert.equal(JSON.stringify([doc, edges]), before)
})

test('saved coordinates bypass the solver for all displayed UIDs, including zeroes', () => {
  const { nodes } = topology(indexMap(doc), edges)
  const saved = [...nodes.keys()].map((uid, i) => ({ uid, x: i * 10, y: -i }))
  const input = structuredClone(saved)
  layout(nodes, 1040, 560, saved)
  layout(nodes, 660, 1040, saved)
  assert.deepEqual(saved, input)
  for (const { uid, x, y } of saved) {
    const point = nodes.get(uid)
    assert.deepEqual([point.x, point.y], [x, y])
    // The automatic layout writes its intermediate positions into left/top.
    assert.deepEqual([point.left, point.top], [0, 0])
  }
})

test('partial layouts keep automatic positions for missing or invalid UIDs', () => {
  const fallback = topology(indexMap(doc), edges).nodes
  const { nodes } = topology(indexMap(doc), edges)
  layout(fallback, 1040, 560)
  const saved = [
    { uid: 'a', x: 1, y: 2 },
    { uid: 'a', x: 3, y: 4 },
    { uid: 'a', x: NaN, y: 2 },
    { uid: 'b', x: 0, y: Infinity },
    { uid: 'c', x: '12', y: 0 },
    null,
    ...['root', 'g', 'h', 'old', 'gone'].map(uid => ({ uid, x: 1, y: 2 }))
  ]
  layout(nodes, 1040, 560, saved)
  for (const [uid, point] of nodes) {
    const auto = fallback.get(uid)
    assert.deepEqual([point.x, point.y], uid === 'a' ? [3, 4] : [auto.x, auto.y])
  }
})

test('resolve one view from content, without relying on the filename or map ID', () => {
  const copy = structuredClone(doc)
  copy.root.data.mmMeta = { edges, groups: 2 }
  assert.equal(readView(copy).graph, true)
  copy.root.data.freeNodeTrees = [node('free', 'topic')]
  assert.equal(readView(copy).graph, false)
  const tree = node('start', 'topic')
  tree.data.mmMeta = { groups: 0, edges: [] }
  assert.equal(readView({ root: tree }).graph, false)
})

test('a graph refuses invalid edges before replacing the active document', () => {
  const copy = structuredClone(doc)
  for (const invalid of [
    null,
    { label: 2 },
    { kind: '??' },
    { to: 'unknown' },
    { from: 'g' }
  ]) {
    copy.root.data.mmMeta = {
      groups: 2,
      edges: [invalid && { ...edges[0], ...invalid }]
    }
    assert.throws(() => readView(copy), /第 1 条连线/)
  }
})
