import test from 'node:test'
import assert from 'node:assert/strict'
import { convert, extract } from './plugins/wiki-map/tools/mind.mjs'
const profile = { title: '虚构图', slug: 'check', path: 'demo.md' }
const sample =
  '### 2 入口\n```mermaid\nflowchart LR\nsubgraph pair["入口"]\na["同名"]\nb["同名"]\nend\na -.->|"第一条"| b\na <-->|"第二条"| b\n```\n'
test('preserve parallel, dashed and bidirectional edges; reject duplicates and unknown syntax', () => {
  const raw = extract(sample, '2 入口')
  const doc = convert(raw, 'demo.md', '2 入口', profile)
  const meta = doc.root.data.mmMeta
  assert.deepEqual(meta.edges, [
    { from: 'check-a', to: 'check-b', label: '第一条', kind: '-.->' },
    { from: 'check-a', to: 'check-b', label: '第二条', kind: '<-->' }
  ])
  assert.equal(doc.root.children[0].children.length, 2)
  assert.throws(() => extract(sample + sample, '2 入口'))
  assert.throws(() =>
    convert(raw + '\na -- break --> c', 'demo.md', '2 入口', profile)
  )
})
test('retain original decision labels when using a short title', () => {
  const doc = convert(
    'flowchart TD\na{"是否继续？"} -->|是| b["继续执行"]\na -->|否| c["结束"]',
    'demo.md',
    '1 验证',
    { ...profile, labels: { b: '继续' } }
  )
  assert.equal(doc.root.children[0].data.sourceText, '继续执行')
  assert.equal(doc.root.children[0].data.text, '是 · 继续')
  assert.equal(doc.root.children[1].data.incoming.from, 'check-a')
})
