import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { prepare, pack, indexMap, duplicate } from './model.mjs'
import { readView } from './view.ts'
import { compileGraph } from './graph-compiler.ts'
import {
  edgeIsBack,
  edgePath,
  ensureFlowEdges,
  flowShape,
  removeFlowEdge,
  setFlowShape,
  updateFlowEdge
} from './flow.ts'

function sample() {
  return JSON.parse(
    fs.readFileSync(new URL('./samples/03-decision.smm', import.meta.url), 'utf8')
  )
}

test('flow shapes map to compatible SMM values and survive save/reopen', () => {
  const { doc } = prepare(sample())
  const decision = indexMap(doc).get('flow-decision').node.data
  assert.equal(flowShape(decision), 'compact-diamond')
  setFlowShape(decision, 'diamond')
  assert.equal(decision.shape, 'diamond')
  assert.equal(decision.flowShape, 'diamond')
  setFlowShape(decision, 'rounded-rectangle')
  assert.equal(decision.shape, 'roundedRectangle')

  const reopened = prepare(JSON.parse(JSON.stringify(pack(doc)))).doc
  const reopenedDecision = indexMap(reopened).get('flow-decision').node.data
  assert.equal(flowShape(reopenedDecision), 'rounded-rectangle')
  assert.equal(ensureFlowEdges(reopened).length, 7)
})

test('parallel conditions remain distinct and retry edges keep their direction', () => {
  const { doc } = prepare(sample())
  const edges = ensureFlowEdges(doc)
  const retry = edges.find(
    edge => edge.from === 'flow-merge' && edge.to === 'flow-decision'
  )
  assert.ok(retry)
  assert.equal(edgeIsBack(indexMap(doc), retry), true)
  assert.match(edgePath(indexMap(doc), retry), /汇流.*需要重发/)

  updateFlowEdge(doc, -1, {
    from: 'flow-decision',
    to: 'flow-resend',
    label: '条件二',
    kind: '-->'
  })
  assert.equal(
    ensureFlowEdges(doc).filter(
      edge => edge.from === 'flow-decision' && edge.to === 'flow-resend'
    ).length,
    2
  )
  const removed = removeFlowEdge(doc, edges.length - 1)
  assert.equal(removed.label, '条件二')
  assert.equal(ensureFlowEdges(doc).length, 7)
})

test('invalid edge edits fail before changing the source document', () => {
  const { doc } = prepare(sample())
  const before = JSON.stringify(doc)
  assert.throws(
    () =>
      updateFlowEdge(doc, 0, {
        from: 'flow-start',
        to: 'missing',
        label: '',
        kind: '-->'
      }),
    /现有节点/
  )
  assert.equal(JSON.stringify(doc), before)
})

test('flow charts do not replace normal TD routes or forests', () => {
  const { doc } = prepare(sample())
  assert.equal(readView(doc).flow, true)
  doc.root.data.freeNodeTrees = [{ data: { uid: 'extra', text: '其它画布' } }]
  assert.equal(readView(doc).flow, false)
  delete doc.root.data.freeNodeTrees
  for (const { node } of indexMap(doc).values()) delete node.data.flowShape
  assert.equal(readView(doc).flow, false)
})

test('copying a decision branch keeps independent edge IDs on save', () => {
  const compiled = compileGraph(prepare(sample()).doc)
  assert.ok(compiled.ok)
  const { doc } = compiled
  duplicate(doc, 'flow-resend')
  const saved = compileGraph(doc)
  assert.ok(saved.ok, JSON.stringify(saved.report.errors))
  const edges = ensureFlowEdges(saved.doc)
  assert.equal(new Set(edges.map(e => e.edgeId)).size, edges.length)
})
