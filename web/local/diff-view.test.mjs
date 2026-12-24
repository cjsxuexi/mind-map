import test from 'node:test'
import assert from 'node:assert/strict'
import {
  diffEdgeMatches,
  readableDiffCode,
  readableDiffValue
} from './diff-view.ts'

const names = new Map([
  ['system-mapop', '云控封路操作'],
  ['system-svc', 'port-service'],
  ['system-as', 'antenna-server'],
  ['system-ant', 'antenna']
])
const name = uid => names.get(uid) || uid

test('renders relation changes with node names instead of UIDs', () => {
  const change = {
    kind: 'edge-added',
    from: 'system-mapop',
    to: 'system-svc',
    uid: 'system-mapop'
  }
  assert.equal(readableDiffCode(change, name), '云控封路操作 → port-service')
  assert.equal(
    readableDiffValue('system-mapop → system-svc · 调用 setMapAdjustment', name),
    '云控封路操作 → port-service · 调用 setMapAdjustment'
  )
})

test('matches relation highlights in either endpoint order', () => {
  const change = { from: 'system-as', to: 'system-ant' }
  assert.equal(diffEdgeMatches(change, 'system-as', 'system-ant'), true)
  assert.equal(diffEdgeMatches(change, 'system-ant', 'system-as'), true)
  assert.equal(diffEdgeMatches(change, 'system-as', 'system-svc'), false)
})
