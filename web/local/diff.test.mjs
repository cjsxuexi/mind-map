import test from 'node:test'
import assert from 'node:assert/strict'
import { compareMaps, DiffInputError } from './diff.ts'

const node = (uid, text, children = [], extra = {}) => ({
  data: { uid, text, ...extra },
  children
})

function sample() {
  const root = node('root', '系统', [
    node('a', '同名', [node('a-child', '旧子树')], {
      note: '入口备注',
      wikiRefs: [{ repo: 'wiki', path: 'docs/a.md', heading: '入口' }],
      image: 'hero',
      shape: 'ellipse'
    }),
    node('b', '同名'),
    node('c', '结束'),
    node('d', '待删除')
  ])
  root.data.mmMeta = {
    formatVersion: 1,
    mapId: 'demo',
    edges: [
      { from: 'a', to: 'c', label: '否', kind: '-->' },
      { from: 'b', to: 'c', label: '备用', kind: '-->' }
    ]
  }
  root.data.imgMap = { hero: 'data:image/png;base64,YQ==' }
  return { root, layout: 'mindMap', view: { scale: 1 } }
}

test('aligns nodes by UID and reports title, move, add, delete, note, chapter, image and shape changes', () => {
  const before = sample()
  const after = structuredClone(before)
  after.root.children[0].data.text = '入口'
  after.root.children[0].data.note = '新备注'
  after.root.children[0].data.wikiRefs[0].heading = '新章节'
  after.root.children[0].data.image = 'replacement'
  after.root.data.imgMap = { replacement: 'data:image/png;base64,Yg==' }
  after.root.children[0].data.shape = 'diamond'
  after.root.children[0].children = []
  after.root.children[2].children = [node('a-child', '旧子树')]
  after.root.children[2].data.text = '结果'
  after.root.children.push(node('added', '新增'))
  after.root.children.splice(3, 1)
  after.root.data.mmMeta.edges = [
    { from: 'a', to: '结果', label: '否', kind: '-->' },
    { from: 'b', to: 'c', label: '备用', kind: '-->' }
  ]
  // Keep the route change explicit and use real endpoint UIDs.
  after.root.data.mmMeta.edges[0].to = 'b'
  after.root.data.mmMeta.reroutes = [
    { from: 'a', oldTo: 'c', newTo: 'b', label: '否' }
  ]

  const report = compareMaps(before, after, {
    baselineLabel: 'before.smm',
    currentLabel: 'after.smm'
  })
  const kinds = report.changes.map(change => change.kind)
  for (const kind of ['title', 'move', 'added', 'removed', 'note', 'chapter', 'image', 'shape', 'reroute'])
    assert.ok(kinds.includes(kind), kind)
  assert.equal(report.baseline.label, 'before.smm')
  assert.equal(report.current.label, 'after.smm')
  assert.equal(report.summary.move, 1)
  assert.equal(report.summary.added, 1)
  assert.equal(report.summary.removed, 1)
  assert.equal(report.changes.find(change => change.kind === 'reroute')?.from, 'a')
  assert.equal(report.changes.find(change => change.kind === 'reroute')?.to, 'b')
  assert.equal(report.nodes.find(node => node.uid === 'a-child').changeIds.some(id => id.startsWith('added:') || id.startsWith('removed:')), false)
  assert.equal(report.nodes.find(node => node.uid === 'a-child').before.parentUid, 'a')
  assert.equal(report.nodes.find(node => node.uid === 'a-child').after.parentUid, 'c')
})

test('same-name nodes align by UID and unrelated presentation changes stay invisible', () => {
  const before = sample()
  const after = structuredClone(before)
  after.root.children[1].data.note = '只改第二个同名节点'
  after.root.data.imgMap = { renamed: after.root.data.imgMap.hero }
  after.root.children[0].data.image = 'renamed'
  after.root.data.view = { scale: 4, x: 99, y: 100 }
  after.root.children[0].data.x = 900
  after.root.children[0].data.y = 400
  after.view = { scale: 0.2, translateX: 12 }
  after.theme = { config: { paddingX: 300 } }
  const report = compareMaps(before, after)
  assert.deepEqual(report.changes.map(change => [change.kind, change.uid]), [['note', 'b']])
})

test('reports only a style change when the shape changes', () => {
  const before = sample()
  const after = structuredClone(before)
  after.root.children[0].data.shape = 'roundedRect'
  const report = compareMaps(before, after)
  assert.deepEqual(report.changes.map(change => change.kind), ['shape'])
  assert.equal(report.zeroBusinessChange, true)
})

test('compares selected files and Git-loaded content through the same deterministic result', () => {
  const before = sample()
  const after = structuredClone(before)
  after.root.children[2].data.text = '结果'
  const selectedFiles = compareMaps(before, after)
  const gitVersions = compareMaps(JSON.parse(JSON.stringify(before)), JSON.parse(JSON.stringify(after)))
  assert.deepEqual(gitVersions.changes, selectedFiles.changes)
  assert.deepEqual(gitVersions.summary, selectedFiles.summary)
})

test('rejects missing baseline, missing or mismatched map IDs and duplicate or missing UIDs', () => {
  assert.throws(
    () => compareMaps(null, sample()),
    error => error instanceof DiffInputError && error.code === 'BASELINE_MISSING'
  )
  const missingId = sample()
  delete missingId.root.data.mmMeta.mapId
  assert.throws(
    () => compareMaps(sample(), missingId),
    error => error instanceof DiffInputError && error.code === 'MAP_ID_MISSING'
  )
  const other = sample()
  other.root.data.mmMeta.mapId = 'other'
  assert.throws(
    () => compareMaps(sample(), other),
    error => error instanceof DiffInputError && error.code === 'MAP_ID_MISMATCH'
  )
  const duplicate = sample()
  duplicate.root.children[1].data.uid = 'a'
  assert.throws(
    () => compareMaps(sample(), duplicate),
    error => error instanceof DiffInputError && error.code === 'DUPLICATE_UID'
  )
  const missingUid = sample()
  delete missingUid.root.children[1].data.uid
  assert.throws(
    () => compareMaps(sample(), missingUid),
    error => error instanceof DiffInputError && error.code === 'UID_MISSING'
  )
})
