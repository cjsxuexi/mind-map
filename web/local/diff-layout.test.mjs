import test from 'node:test'
import assert from 'node:assert/strict'
import { architectureTree } from './diff-layout.ts'
import { compareMaps } from './diff.ts'

const node = (uid, text, children = []) => ({ data: { uid, text }, children })

function map() {
  const root = node('root', '系统', [
    node('service', '服务', [node('old', '旧节点')]),
    node('keep', '保留')
  ])
  root.data.mmMeta = { mapId: 'layout-test' }
  return { root }
}

test('lays out the current hierarchy and keeps deleted nodes as ghosts', () => {
  const before = map()
  const after = structuredClone(before)
  after.root.children[0].children = []
  after.root.children.push(node('new', '新节点'))
  const tree = architectureTree(compareMaps(before, after))
  const root = tree.nodes.find(item => item.uid === 'root')
  const deleted = tree.nodes.find(item => item.uid === 'old')
  const added = tree.nodes.find(item => item.uid === 'new')
  assert.equal(root?.parentUid, null)
  assert.equal(deleted?.removed, true)
  assert.equal(deleted?.parentUid, 'service')
  assert.equal(added?.changed, true)
  assert.ok(tree.links.some(link => link.to.uid === 'service'))
  assert.ok(tree.width >= 760)
})
