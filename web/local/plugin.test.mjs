import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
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

test('UID candidate batches are atomic and preserve the source file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mind-map-patch-'))
  const source = path.join(dir, 'source.smm')
  const output = path.join(dir, 'candidate.smm')
  const doc = {
    root: {
      data: { uid: 'root', text: 'Root', mmMeta: { mapId: 'demo', formatVersion: 1, edges: [{ from: 'a', to: 'c', label: 'old' }] } },
      children: [
        { data: { uid: 'a', text: 'A' }, children: [{ data: { uid: 'a1', text: 'A1' }, children: [] }] },
        { data: { uid: 'b', text: 'B' }, children: [] },
        { data: { uid: 'c', text: 'C' }, children: [] }
      ]
    }
  }
  fs.writeFileSync(source, JSON.stringify(doc, null, 2) + '\n')
  const original = fs.readFileSync(source)
  const base = crypto.createHash('sha256').update(original).digest('hex')
  const request = path.join(dir, 'request.json')
  fs.writeFileSync(request, JSON.stringify({
    mapId: 'demo', base, reason: 'review the route and add the missing branch',
    ops: [
      { op: 'set', uid: 'b', field: 'title', old: 'B', value: 'B updated' },
      { op: 'add-child', parentUid: 'b', childUid: 'b1', title: 'B1', note: 'new branch' },
      { op: 'move-subtree', uid: 'a1', oldParentUid: 'a', parentUid: 'b' },
      { op: 'reroute', from: 'a', oldTo: 'c', newTo: 'b', oldLabel: 'old', label: 'new' }
    ]
  }, null, 2))
  const run = spawnSync(process.execPath, ['plugins/wiki-map/tools/mind.mjs', 'candidate', source, request, output], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(fs.readFileSync(source), original)
  const result = JSON.parse(run.stdout)
  assert.equal(result.changes.length, 4)
  assert.equal(result.diffCount > 0, true)
  const next = JSON.parse(fs.readFileSync(output, 'utf8'))
  assert.equal(next.root.children[1].data.text, 'B updated')
  assert.deepEqual(next.root.children[1].children.map(node => node.data.uid), ['b1', 'a1'])
  assert.deepEqual(next.root.data.mmMeta.edges[0], { from: 'a', to: 'b', label: 'new' })
  const candidate = JSON.parse(fs.readFileSync(result.candidate, 'utf8'))
  assert.equal(candidate.status, 'pending')
  assert.equal(candidate.reason, 'review the route and add the missing branch')
  const replay = path.join(dir, 'replayed.smm')
  const replayRun = spawnSync(process.execPath, ['plugins/wiki-map/tools/mind.mjs', 'replay', result.candidate, replay], { encoding: 'utf8' })
  assert.equal(replayRun.status, 0, replayRun.stderr)
  assert.deepEqual(JSON.parse(fs.readFileSync(replay, 'utf8')), next)
  const diffRun = spawnSync(process.execPath, ['plugins/wiki-map/tools/mind.mjs', 'diff', source, output], { encoding: 'utf8' })
  assert.equal(diffRun.status, 0, diffRun.stderr)
  assert.equal(JSON.parse(diffRun.stdout).changes.length > 0, true)
  const rejected = spawnSync(process.execPath, ['plugins/wiki-map/tools/mind.mjs', 'reject', result.candidate, 'reviewer'], { encoding: 'utf8' })
  assert.equal(rejected.status, 0, rejected.stderr)
  assert.equal(JSON.parse(rejected.stdout).status, 'rejected')

  const bad = path.join(dir, 'bad.json')
  fs.writeFileSync(bad, JSON.stringify({ mapId: 'demo', base, reason: 'must fail', ops: [{ op: 'set', uid: 'b', field: 'note', old: 'wrong', value: 'x' }] }))
  const failed = spawnSync(process.execPath, ['plugins/wiki-map/tools/mind.mjs', 'patch', source, bad, path.join(dir, 'bad.smm')], { encoding: 'utf8' })
  assert.notEqual(failed.status, 0)
  assert.equal(fs.existsSync(path.join(dir, 'bad.smm')), false)
  assert.deepEqual(fs.readFileSync(source), original)
})
