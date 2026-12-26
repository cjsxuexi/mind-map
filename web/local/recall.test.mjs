import test from 'node:test'
import assert from 'node:assert/strict'
import {
  answerRecord,
  createRecord,
  dueRecords,
  exportCsv,
  importCsv,
  mergeRecords,
  recordKey,
  starterTemplate
} from './recall.ts'

const date = value => new Date(value)

test('keeps map and uid as the stable review key', () => {
  const a = createRecord('map-a', 'same', 'question', date('2026-01-01T00:00:00Z'))
  const b = createRecord('map-b', 'same', 'question', date('2026-01-01T00:00:00Z'))
  assert.notEqual(recordKey(a), recordKey(b))
  assert.deepEqual(starterTemplate('question'), ['关键条件', '推理', '边界', '错因', '变式'])
  assert.deepEqual(starterTemplate('article'), ['主张', '机制', '证据', '反例', '应用'])
})

test('schedules missed answers for tomorrow and correct answers through intervals', () => {
  const now = date('2026-01-01T10:00:00Z')
  let record = createRecord('map', 'uid', 'question', now)
  record = answerRecord(record, 'missed', now, '漏掉重复值')
  assert.equal(record.failures, 1)
  assert.equal(record.dueAt, '2026-01-02T10:00:00.000Z')
  record = answerRecord(record, 'missed', now, '忘记空数组')
  assert.deepEqual(record.mistakes, ['漏掉重复值', '忘记空数组'])
  record = answerRecord(record, 'correct', now)
  assert.equal(record.dueAt, '2026-01-02T10:00:00.000Z')
  record = answerRecord(record, 'correct', now)
  assert.equal(record.dueAt, '2026-01-04T10:00:00.000Z')
})

test('due queue is isolated by map and ordered by due date', () => {
  const now = date('2026-01-10T00:00:00Z')
  const late = createRecord('map', 'late', 'question', date('2026-01-01T00:00:00Z'))
  late.dueAt = '2026-01-05T00:00:00.000Z'
  const other = createRecord('other', 'other', 'question', date('2026-01-01T00:00:00Z'))
  const early = createRecord('map', 'early', 'question', date('2026-01-01T00:00:00Z'))
  early.dueAt = '2026-01-02T00:00:00.000Z'
  assert.deepEqual(dueRecords([late, other, early], 'map', now).map(item => item.uid), ['early', 'late'])
})

test('CSV roundtrip preserves Chinese, commas, quotes, newlines and dates', () => {
  const record = createRecord('项目,甲', 'uid-1', 'article', date('2026-01-01T00:00:00Z'))
  record.dueAt = '2026-02-03T04:05:06.000Z'
  record.mistakes = ['中文，错因', '第二行\n仍保留']
  record.variants = ['“批量处理”一定更快吗？']
  const csv = exportCsv([record])
  const [parsed] = importCsv(csv)
  assert.deepEqual(parsed, record)
})

test('CSV rejects a different schema and merges repeated mistakes', () => {
  assert.throws(() => importCsv('mapId,uid\na,b\n'), /标题不匹配/)
  const a = createRecord('map', 'uid', 'question')
  a.mistakes = ['a']
  const b = createRecord('map', 'uid', 'question')
  b.mistakes = ['b']
  assert.deepEqual(mergeRecords([a], [b])[0].mistakes, ['a', 'b'])
})
