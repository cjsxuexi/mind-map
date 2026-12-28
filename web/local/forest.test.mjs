import test from 'node:test'
import assert from 'node:assert/strict'
import { prepare, project } from './model.mjs'
import { arrangeForest } from './forest.ts'

const node = (uid, x, y) => ({
  data: { uid, text: uid, customLeft: x, customTop: y },
  children: []
})

test('project keeps valid root anchors only on a full forest, without changing the source', () => {
  const root = node('main', 0, -90)
  root.data.freeNodeTrees = [
    node('placed', 1200, 1800),
    node('half', 42),
    node('text', '12', 10),
    node('infinite', 0, Infinity),
    node('zero', -80, 0)
  ]
  const child = node('child', 15, 20)
  Object.assign(child.data, {
    text: '<b>校验</b> · 第一个请求',
    incoming: { label: '允许' },
    fillColor: '#abcdef',
    color: 'url(http://example.org)',
    dir: 'left',
    fontWeight: 'bold',
    note: '备注'
  })
  root.data.freeNodeTrees[0].children.push(child)
  const { doc } = prepare({ root })
  const before = structuredClone(doc)
  const view = project(doc, null, new Set(['child']))
  const coords = n => [n.data.customLeft, n.data.customTop]
  assert.deepEqual(coords(view), [0, -90])
  assert.deepEqual(view.data.freeNodeTrees.map(coords), [
    [1200, 1800],
    [undefined, undefined],
    [undefined, undefined],
    [undefined, undefined],
    [-80, 0]
  ])
  assert.deepEqual(view.data.freeNodeTrees[0].children[0].data, {
    uid: 'child',
    text: '校验\n第一个请求',
    expand: false,
    fillColor: '#abcdef',
    dir: 'left',
    fontWeight: 'bold'
  })
  for (const uid of ['main', 'placed', 'child']) {
    const focus = project(doc, uid, new Set())
    assert.deepEqual(coords(focus), [undefined, undefined])
    assert.equal(focus.data.freeNodeTrees, undefined)
  }
  assert.deepEqual(doc, before)
})

function rendered(left, top, pinned = false, children = []) {
  const data = pinned ? { customLeft: left, customTop: top } : {}
  return {
    get left() {
      return this.customLeft ?? left
    },
    set left(x) {
      left = x
    },
    get top() {
      return this.customTop ?? top
    },
    set top(y) {
      top = y
    },
    ...data,
    getData: key => data[key],
    width: 80,
    height: 40,
    children,
    renders: 0,
    render() {
      this.renders++
    }
  }
}

test('reserve anchors before packing, measure descendants, translate whole trees once', () => {
  const main = rendered(0, 0, false, [rendered(160, 200)])
  const auto = rendered(0, 0, false, [rendered(-100, -50)])
  const fixed = rendered(0, 300, true)
  const conflict = rendered(400, 200, true, [rendered(170, 195)])
  const duplicate = rendered(0, 300, true)
  const trees = [main, auto, fixed, conflict, duplicate]
  const points = () => trees.map(t => [t.left, t.top, t.renders])
  arrangeForest(trees)
  assert.deepEqual(points()[0], [0, 0, 0])
  assert.deepEqual(points()[2], [0, 300, 0])
  assert.equal(auto.left - auto.children[0].left, 100)
  assert.equal(auto.top - auto.children[0].top, 50)
  assert.equal(conflict.left - conflict.children[0].left, 230)
  for (const t of [auto, conflict, duplicate]) {
    assert.equal(t.renders, 1)
    for (const a of [t, ...t.children]) {
      for (const other of trees.filter(r => r !== t)) {
        for (const b of [other, ...other.children])
          assert.ok(Math.abs(a.left - b.left) >= 80 || Math.abs(a.top - b.top) >= 40)
      }
    }
  }
  const first = points()
  arrangeForest(trees)
  assert.deepEqual(points(), first)
  main.children = []
  arrangeForest(trees)
  assert.deepEqual([conflict.left, conflict.top], [400, 200])
  assert.equal(conflict.getData('customTop'), 200)
})
