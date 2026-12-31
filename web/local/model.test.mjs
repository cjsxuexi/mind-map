import test from 'node:test'
import assert from 'node:assert/strict'
import {
  prepare,
  indexMap,
  duplicate,
  moveNode,
  setImage,
  pack,
  FileSession,
  rows,
  project
} from './model.mjs'
const node = (uid, text, children = []) => ({ data: { uid, text }, children })
function sample() {
  const a = node('a', '超时'),
    b = node('b', '超时')
  a.data.nodeLink = 'b'
  a.data.associativeLineTargets = ['b']
  a.data.associativeLineText = { b: 'yes' }
  a.data.wikiRefs = [{ heading: '来源' }]
  const root = node('root', 'demo', [node('P', '一', [a, b]), node('Q', '二')])
  root.data.freeNodeTrees = [node('R', '游离', [node('s', '超时')])]
  root.data.generalization = { uid: 'G', text: '小结' }
  return {
    root,
    view: { test: 1 },
    layout: 'mindMap',
    theme: { template: 'default', config: {} },
    extra: { key: 7 }
  }
}
test('full tree, forest, duplicates, legacy and extensions', () => {
  const f = sample()
  const { doc } = prepare(f)
  assert.equal(rows(doc).length, 7)
  assert.equal(
    indexMap(doc)
      .get('s')
      .path.join('/'),
    '游离/超时'
  )
  assert.deepEqual(prepare(pack(doc)).doc, doc)
  assert.equal(
    prepare(pack(doc), true).doc.root.data.mmMeta.mapId ===
      doc.root.data.mmMeta.mapId,
    false
  )
  assert.deepEqual(doc.extra, { key: 7 })
  const legacy = prepare(node(undefined, '旧图'))
  assert.ok(legacy.bare && legacy.missing === 1)
  assert.equal(pack(legacy.doc, true).data.text, '旧图')
  f.root.data.freeNodeTrees[0].data.uid = 'G'
  assert.throws(() => prepare(f), /小结.*游离|游离.*小结/)
})
test('copy remaps internal references; move never changes uid', () => {
  const { doc } = prepare(sample())
  const uid = duplicate(doc, 'P'),
    [a, b] = indexMap(doc).get(uid).node.children
  assert.notEqual(a.data.uid, 'a')
  assert.equal(a.data.nodeLink, b.data.uid)
  assert.deepEqual(a.data.associativeLineTargets, [b.data.uid])
  assert.equal(a.data.associativeLineText[b.data.uid], 'yes')
  assert.throws(() => moveNode(doc, 'P', 'a'))
  moveNode(doc, 'a', 'Q')
  assert.equal(indexMap(doc).get('a').parent.data.uid, 'Q')
  assert.equal(indexMap(doc).get('a').node.data.wikiRefs[0].heading, '来源')
})
test('images deduplicate and survive replacement and focus', () => {
  const { doc } = prepare(sample()),
    src = 'data:image/png;base64,bWluZA=='
  for (const id of ['a', 's']) setImage(doc, id, src, { width: 20, height: 10 })
  assert.equal(Object.keys(doc.root.data.imgMap).length, 1)
  setImage(doc, 'a', null)
  const view = project(doc, 's', new Set())
  assert.equal(view.data.image, src)
  assert.equal(Object.keys(doc.root.data.imgMap).length, 1)
  assert.equal(rows(doc).length, 7)
})
test('copied route subtrees and moved children keep the graph consistent', () => {
  const { doc } = prepare(sample())
  doc.root.data.mmMeta.edges = [
    { from: 'root', to: 'P', kind: '-->', label: '' },
    { from: 'P', to: 'a', kind: '-->', label: 'yes' }
  ]
  Object.assign(doc.root.data.mmMeta, { direction: 'TD', groups: 0 })
  const id = duplicate(doc, 'P')
  const copyChild = indexMap(doc).get(id).node.children[0].data.uid
  const edges = doc.root.data.mmMeta.edges
  assert.equal(edges.find(e => e.to === id).from, 'root')
  assert.equal(edges.find(e => e.to === copyChild).from, id)
  moveNode(doc, 'a', 'Q')
  assert.equal(edges.find(e => e.to === 'a').from, 'Q')
  assert.equal(edges.find(e => e.to === copyChild).label, 'yes')
})
test('conflict and permission failure cannot report success or overwrite a changed file', async () => {
  let str = 'initial',
    fail = false,
    count = 0
  const handle = {
    getFile: async () => new File([str], 'a.smm'),
    createWritable: async () => {
      if (fail) throw Error('拒绝')
      let staged
      return {
        write: async s => {
          staged = s
          count++
        },
        close: async () => {
          str = staged
        }
      }
    }
  }
  const session = new FileSession(handle, str)
  await Promise.all([session.save('a'), session.save('b')])
  assert.equal(str, 'b')
  fail = true
  await assert.rejects(session.save('c'), /拒绝/)
  str = 'changed'
  await assert.rejects(session.save('d'), /外部/)
  assert.equal(count, 2)
  assert.equal(str, 'changed')
})
