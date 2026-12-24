import test from 'node:test'
import assert from 'node:assert/strict'
import { accessDigest, approveCandidate, canAccess, createCandidate, createReaderPackage, rejectCandidate } from './reader.ts'

const ref = { repo: 'wiki', path: 'domain/architecture.md', heading: '2.1 系统边界总图' }
const image = 'data:image/png;base64,aW1hZ2U='

function source() {
  return {
    layout: 'logicalStructure',
    root: {
      data: {
        uid: 'root',
        text: '系统边界',
        mmMeta: { formatVersion: 1, mapId: 'system', title: '系统边界总图' },
        imgMap: { hero: image },
        reviewHistory: [{ note: '个人复习内容不应发布' }]
      },
      children: [
        {
          data: {
            uid: 'gateway',
            text: '网关',
            note: '保留给同事阅读的说明',
            expand: false,
            image: 'hero',
            wikiRefs: [ref]
          },
          children: [{ data: { uid: 'device', text: '设备' }, children: [] }]
        }
      ]
    }
  }
}

async function pkg() {
  return createReaderPackage(source(), {
    mapVersion: 'review-1',
    sourceCommit: '0123456789abcdef',
    readTokens: ['reader-token'],
    editTokens: ['editor-token'],
    allowedWikiRefs: [ref]
  })
}

test('reader package keeps approved notes, images, hidden branches and Wiki provenance', async () => {
  const result = await pkg()
  const node = result.map.root.children[0].data
  assert.equal(node.note, '保留给同事阅读的说明')
  assert.equal(node.expand, false)
  assert.equal(result.map.root.data.imgMap.hero, image)
  assert.deepEqual(node.wikiRefs, [ref])
  assert.equal('reviewHistory' in result.map.root.data, false)
  assert.equal(result.manifest.mapVersion, 'review-1')
  assert.equal(result.manifest.sourceCommit, '0123456789abcdef')
})

test('access and edit permissions reject an unauthorized identity', async () => {
  const result = await pkg()
  assert.equal(await canAccess(result, 'reader-token'), true)
  assert.equal(await canAccess(result, 'editor-token'), false)
  assert.equal(await canAccess(result, 'editor-token', 'edit'), true)
  assert.equal(await canAccess(result, 'wrong-token'), false)
  assert.equal(result.manifest.permissions.readDigests[0], await accessDigest('reader-token'))
})

test('unapproved links and Wiki chapters are rejected before a package is created', async () => {
  await assert.rejects(
    createReaderPackage(source(), {
      mapVersion: 'review-1',
      sourceCommit: 'working-tree',
      readTokens: ['reader-token'],
      allowedWikiRefs: []
    }),
    /Wiki 引用未获准/
  )
  const unsafe = source()
  unsafe.root.children[0].data.note = 'see https://example.org'
  await assert.rejects(
    createReaderPackage(unsafe, {
      mapVersion: 'review-1',
      sourceCommit: 'working-tree',
      readTokens: ['reader-token'],
      allowedWikiRefs: [ref]
    }),
    /未批准路径或外链/
  )
})

test('candidate changes stay separate until a permitted human approval creates a new version', async () => {
  const original = await pkg()
  const candidate = await createCandidate(
    original,
    {
      mapId: 'system',
      base: original.manifest.contentDigest,
      uid: 'gateway',
      field: 'note',
      old: '保留给同事阅读的说明',
      value: '审核后的说明',
      reason: '补充审阅后的说明'
    },
    { editorToken: 'editor-token', author: '同事 A' }
  )
  assert.equal(candidate.status, 'pending')
  assert.equal(original.map.root.children[0].data.note, '保留给同事阅读的说明')
  const result = await approveCandidate(original, candidate, {
    reviewer: '审阅人',
    reviewerToken: 'editor-token',
    version: 'review-2',
    sourceCommit: 'fedcba9876543210'
  })
  assert.equal(result.candidate.status, 'approved')
  assert.equal(result.package.manifest.mapVersion, 'review-2')
  assert.equal(result.package.manifest.parentVersion, 'review-1')
  assert.equal(result.package.manifest.sourceCommit, 'fedcba9876543210')
  assert.equal(result.package.map.root.children[0].data.note, '审核后的说明')
  assert.equal(original.manifest.mapVersion, 'review-1')
  assert.equal(original.map.root.children[0].data.note, '保留给同事阅读的说明')
})

test('stale, wrong-old-value and unauthorized candidate requests are rejected atomically', async () => {
  const original = await pkg()
  await assert.rejects(
    createCandidate(original, { mapId: 'system', base: 'old', uid: 'gateway', field: 'note', old: '', value: 'x', reason: 'x' }, { editorToken: 'editor-token', author: 'A' }),
    /基线已过期/
  )
  await assert.rejects(
    createCandidate(original, { mapId: 'system', base: original.manifest.contentDigest, uid: 'gateway', field: 'note', old: 'wrong', value: 'x', reason: 'x' }, { editorToken: 'editor-token', author: 'A' }),
    /旧值与基线不符/
  )
  await assert.rejects(
    createCandidate(original, { mapId: 'system', base: original.manifest.contentDigest, uid: 'gateway', field: 'note', old: '保留给同事阅读的说明', value: 'x', reason: 'x' }, { editorToken: 'wrong', author: 'A' }),
    /没有候选修改权限/
  )
})

test('rebuilding from the previous source commit yields the immutable previous reader version', async () => {
  const old = await createReaderPackage(source(), {
    mapVersion: 'review-1',
    sourceCommit: '0123456789abcdef',
    readTokens: ['reader-token'],
    allowedWikiRefs: [ref]
  })
  const rebuilt = await createReaderPackage(source(), {
    mapVersion: 'review-1-rebuilt',
    sourceCommit: '0123456789abcdef',
    readTokens: ['reader-token'],
    allowedWikiRefs: [ref]
  })
  assert.deepEqual(rebuilt.map, old.map)
  assert.equal(rebuilt.manifest.contentDigest, old.manifest.contentDigest)
  assert.equal(rebuilt.manifest.sourceCommit, old.manifest.sourceCommit)
})

test('rejected candidates leave the package and the candidate base unchanged', async () => {
  const original = await pkg()
  const candidate = await createCandidate(original, {
    mapId: 'system', base: original.manifest.contentDigest, uid: 'gateway', field: 'note', old: '保留给同事阅读的说明', value: '不采用', reason: '待核对'
  }, { editorToken: 'editor-token', author: '同事 B' })
  const rejected = rejectCandidate(candidate, '审阅人')
  assert.equal(rejected.status, 'rejected')
  assert.equal(original.map.root.children[0].data.note, '保留给同事阅读的说明')
  assert.equal(candidate.status, 'pending')
})
