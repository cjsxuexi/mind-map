import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { addGraphEdge, compileGraph, removeGraphEdge, updateGraphEdge } from './graph-compiler.ts'

function sample() {
  return {
    root: {
      data: {
        uid: 'root',
        text: '系统',
        role: 'overview',
        mmMeta: {
          formatVersion: 1,
          mapId: 'system',
          groups: 1,
          custom: { keep: true },
          edges: [
            {
              edgeId: 'e-http',
              from: 'a',
              to: 'b',
              label: 'HTTP',
              kind: '-.->',
              controlPoints: [{ x: 3, y: 4 }],
              unknownEdgeField: 'preserve'
            },
            { edgeId: 'e-tcp', from: 'a', to: 'b', label: 'TCP', kind: '-->' }
          ]
        }
      },
      children: [
        { data: { uid: 'a', text: '入口', note: '保留备注', wikiRefs: [{ repo: 'wiki', path: 'docs/a.md', heading: 'A' }], image: 'data:image/png;base64,YQ==' }, children: [] },
        { data: { uid: 'b', text: '服务', unknownNodeField: { keep: 1 } }, children: [] }
      ]
    }
  }
}

test('compiles a full SMM copy with stable layout and parallel edges', () => {
  const input = sample()
  const before = JSON.stringify(input)
  const result = compileGraph(input, { wikiIndex: { chapters: [{ repo: 'wiki', path: 'docs/a.md', heading: 'A' }] } })
  assert.equal(result.ok, true)
  assert.equal(JSON.stringify(input), before)
  assert.deepEqual(result.doc.root.data.mmMeta.edges.map(e => e.edgeId), ['e-http', 'e-tcp'])
  assert.equal(result.doc.root.data.mmMeta.edges[0].unknownEdgeField, 'preserve')
  assert.deepEqual(result.doc.root.data.children, undefined)
  assert.equal(result.doc.root.children[0].data.note, '保留备注')
  assert.equal(result.doc.root.children[1].data.unknownNodeField.keep, 1)
  assert.equal(result.doc.root.data.mmMeta.graphLayout.version, 1)
  assert.deepEqual(result.doc.root.data.mmMeta.graphLayout.edges.map(e => e.edgeId), ['e-http', 'e-tcp'])
  const again = compileGraph(result.doc, { wikiIndex: { chapters: [{ repo: 'wiki', path: 'docs/a.md', heading: 'A' }] } })
  assert.deepEqual(again.doc.root.data.mmMeta.graphLayout, result.doc.root.data.mmMeta.graphLayout)
})

test('recompilation preserves edited graph node positions', () => {
  const result = compileGraph(sample())
  assert.equal(result.ok, true)
  const moved = result.doc.root.data.mmMeta.graphLayout.nodes.find(
    node => node.uid === 'a'
  )
  moved.x = 777
  moved.y = 291
  const reopened = compileGraph(result.doc)
  assert.equal(reopened.ok, true)
  const restored = reopened.doc.root.data.mmMeta.graphLayout.nodes.find(
    node => node.uid === 'a'
  )
  assert.deepEqual({ x: restored.x, y: restored.y }, { x: 777, y: 291 })
})

test('legacy associativeLineTargets has an explicit migration diagnostic', () => {
  const doc = sample()
  delete doc.root.data.mmMeta.edges
  doc.root.children[0].data.associativeLineTargets = ['b']
  const result = compileGraph(doc)
  assert.equal(result.ok, true)
  assert.equal(result.upgraded, true)
  assert.equal(result.diagnostics[0].rule, 'EDGE011')
  assert.equal(result.doc.root.data.mmMeta.edges[0].from, 'a')
  assert.equal(result.doc.root.data.mmMeta.edges[0].to, 'b')
})

test('legacy parallel targets fail without pretending they are lossless', () => {
  const doc = sample()
  delete doc.root.data.mmMeta.edges
  doc.root.children[0].data.associativeLineTargets = ['b', 'b']
  const result = compileGraph(doc)
  assert.equal(result.ok, false)
  assert.ok(result.diagnostics.some(d => d.rule === 'EDGE011' && d.severity === 'error'))
})

test('edge edits address edgeId and leave unrelated data untouched', () => {
  const doc = sample()
  const moved = updateGraphEdge(doc, 'e-http', { label: 'HTTPS', kind: '-->' })
  assert.equal(moved.root.data.mmMeta.edges[0].label, 'HTTPS')
  assert.equal(moved.root.data.mmMeta.edges[0].controlPoints[0].x, 3)
  const added = addGraphEdge(moved, { from: 'b', to: 'a', label: 'reply', kind: '<-->' })
  assert.equal(added.root.data.mmMeta.edges.length, 3)
  const removed = removeGraphEdge(added, 'e-tcp')
  assert.deepEqual(removed.root.data.mmMeta.edges.map(e => e.edgeId), ['e-http', 'edge-b-a-3'])
})

test('invalid compile never returns a writable document', () => {
  const doc = sample()
  doc.root.data.mmMeta.edges[0].to = 'missing'
  const result = compileGraph(doc)
  assert.equal(result.ok, false)
  assert.equal(result.doc, undefined)
  assert.ok(result.report.errors.some(issue => issue.rule === 'EDGE005'))
})

test('compile CLI leaves the source untouched when diagnostics block compilation', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mind-map-compile-'))
  try {
    const input = sample()
    input.root.data.mmMeta.edges[0].to = 'missing'
    const file = path.join(dir, 'bad.smm')
    const original = JSON.stringify(input, null, 2) + '\n'
    fs.writeFileSync(file, original)
    const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'compile.mjs')
    const result = spawnSync(process.execPath, [script, file], { encoding: 'utf8' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /EDGE005/)
    assert.equal(fs.readFileSync(file, 'utf8'), original)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
