import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { headings, wikiRequest } from './wiki-server.ts'

const base = [
  '# Guide',
  '',
  '## Retry',
  'condition one',
  '',
  '### Detail',
  'keep this child section',
  '',
  '## Other',
  'other body'
].join('\n')

function fixture(t, body = base) {
  const dir = fs.mkdtempSync(path.join(import.meta.dirname, '.impact-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const source = { repo: 'wiki', root: dir, files: ['guide.md'] }
  const write = value => fs.writeFileSync(path.join(dir, 'guide.md'), value)
  write(body)
  const ref = { repo: 'wiki', path: 'guide.md', heading: 'Retry' }
  const bindings = ['node-a', 'node-b', 'node-c'].map(nodeUid => ({
    mapId: 'map-one',
    nodeUid,
    ref
  }))
  const call = (action, extra = {}) =>
    wikiRequest([source], { action, bindings: [...bindings, ...(extra.bindings || [])], ...extra }, dir)
  return { dir, source, write, ref, bindings, call }
}

test('three nodes share one reverse-index entry and only changed chapters are returned', t => {
  const { write, ref, bindings, call } = fixture(t)
  call('snapshot')
  assert.deepEqual(call('impact').items, [])

  write(base.replace('condition one', 'condition changed'))
  const result = call('impact')
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].status, 'changed')
  assert.deepEqual(result.items[0].nodeUids, ['node-a', 'node-b', 'node-c'])
  assert.deepEqual(result.items[0].pendingNodeUids, ['node-a', 'node-b', 'node-c'])
  assert.deepEqual(result.items[0].ref, ref)
  assert.doesNotMatch(JSON.stringify(result), /condition changed/)

  call('review', { mapId: 'map-one', nodeUid: 'node-a', ref })
  const afterOne = call('impact').items[0]
  assert.deepEqual(afterOne.pendingNodeUids, ['node-b', 'node-c'])
  assert.deepEqual(afterOne.nodeUids, bindings.map(item => item.nodeUid))
})

test('rename, duplicate, deletion, no permission and no baseline are distinct', t => {
  const { source, write, ref, bindings, call } = fixture(t)
  call('snapshot')

  write(base.replace('## Retry', '## Retry renamed'))
  let item = call('impact').items[0]
  assert.equal(item.status, 'renamed')
  assert.equal(item.currentHeading, 'Retry renamed')
  assert.equal(item.rebind, false)

  write(base)
  call('snapshot')
  write(base.replace('## Retry', '## Retry\nfirst\n\n## Retry\nsecond'))
  item = call('impact').items[0]
  assert.equal(item.status, 'ambiguous')

  write(base)
  call('snapshot')
  write(base.replace(/^## Retry[\s\S]*?\n## Other/m, '## Other'))
  item = call('impact').items[0]
  assert.equal(item.status, 'deleted')

  write(base)
  call('snapshot')
  source.files = []
  item = call('impact').items[0]
  assert.equal(item.status, 'unauthorized')

  source.files = ['guide.md']
  const other = {
    mapId: 'map-one',
    nodeUid: 'node-other',
    ref: { repo: 'wiki', path: 'guide.md', heading: 'Other' }
  }
  const result = call('impact', { bindings: [other] })
  assert.equal(result.items[0].status, 'no-baseline')
})

test('code block headings are ignored by snapshot and impact parsing', t => {
  const { dir, write, call } = fixture(t)
  write([
    '# Guide',
    '',
    '## Retry',
    'same',
    '',
    '```markdown',
    '## Retry',
    '```',
    '',
    '## Other',
    'other'
  ].join('\n'))
  assert.deepEqual(
    headings(fs.readFileSync(path.join(dir, 'guide.md'), 'utf8')).map(row => row.heading),
    ['Guide', 'Retry', 'Other']
  )
  call('snapshot')
  assert.deepEqual(call('impact').items, [])
})
