import test from 'node:test'
import assert from 'node:assert/strict'
import { compileGraphData } from '../src/utils/graphAdapter.js'

const document = () => ({
  root: {
    data: {
      uid: 'root',
      text: 'root',
      mmMeta: {
        edges: [
          { edgeId: 'one', from: 'a', to: 'b', label: 'one' },
          { edgeId: 'two', from: 'a', to: 'b', label: 'two' }
        ]
      }
    },
    children: [
      { data: { uid: 'a', text: 'a', note: 'keep' }, children: [] },
      { data: { uid: 'b', text: 'b' }, children: [] }
    ]
  }
})

test('editor graph adapter round-trips parallel edge IDs and unknown node fields', () => {
  const source = document()
  const result = compileGraphData(source)
  assert.equal(result.ok, true)
  assert.deepEqual(result.data.root.data.mmMeta.edges.map(edge => edge.edgeId), ['one', 'two'])
  assert.equal(result.data.root.children[0].data.note, 'keep')
  assert.equal(result.data.root.data.mmMeta.graphLayout.edges.length, 2)
  assert.equal(source.root.data.mmMeta.graphLayout, undefined)
})

test('editor adapter reports duplicate legacy targets before saving', () => {
  const source = document()
  delete source.root.data.mmMeta.edges
  source.root.children[0].data.associativeLineTargets = ['b', 'b']
  const result = compileGraphData(source)
  assert.equal(result.ok, false)
  assert.equal(result.diagnostics[0].rule, 'EDGE011')
})
