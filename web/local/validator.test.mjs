import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { validateMap } from './validator.ts'
import { label } from './model.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))

const chapter = {
  repo: 'wiki',
  path: 'docs/guide.md',
  heading: '系统边界总图',
  line: 10,
  duplicate: false
}

function sample() {
  return {
    root: {
      data: {
        uid: 'root',
        text: '示例导图',
        mmMeta: {
          formatVersion: 1,
          mapId: 'demo',
          edges: [
            { from: 'a', to: 'b', label: '主路径', kind: '-->' },
            { from: 'b', to: 'a', label: '回边', kind: '-.->' }
          ]
        },
        imgMap: { hero: 'data:image/png;base64,YQ==' },
        freeNodeTrees: [
          { data: { uid: 'free-root', text: '另一棵树' }, children: [] }
        ]
      },
      children: [
        {
          data: {
            uid: 'a',
            text: '入口',
            image: 'hero',
            wikiRefs: [structuredClone(chapter)]
          },
          children: []
        },
        { data: { uid: 'b', text: '处理' }, children: [] }
      ]
    },
    layout: 'mindMap'
  }
}

test('validates a complete forest with a legal back edge and an indexed Wiki chapter', () => {
  const before = JSON.stringify(sample())
  const report = validateMap(sample(), { wikiIndex: { chapters: [chapter] } })
  assert.equal(report.ok, true)
  assert.equal(report.status, 'verified')
  assert.deepEqual(report.errors, [])
  assert.deepEqual(report.warnings, [])
  assert.equal(JSON.stringify(sample()), before)
})

test('keeps literal XML titles while rejecting empty rich text and whitespace', () => {
  const doc = sample()
  const { root } = doc
  root.data.text = '<bean lazy-init="true">'
  root.data.richText = false
  assert.equal(label(root), root.data.text)
  assert.equal(validateMap(doc).ok, true)
  root.data.text = '  '
  assert.ok(validateMap(doc).errors.some(error => error.rule === 'NODE002'))
  root.data.richText = true
  root.data.text = '<p><br></p>'
  assert.ok(validateMap(doc).errors.some(error => error.rule === 'NODE002'))
  root.data.text = '<p>标题</p>'
  assert.equal(label(root), '标题')
  delete root.data.richText
  assert.equal(label(root), '标题')
})

test('locates the required structural and reference failures', () => {
  const cases = [
    ['cross-tree duplicate UID', doc => {
      doc.root.data.freeNodeTrees[0].data.uid = 'a'
    }, 'UID003', '$.root.data.freeNodeTrees[0].data.uid'],
    ['missing image', doc => {
      doc.root.children[0].data.image = 'missing'
    }, 'IMG003', '$.root.children[0].data.image'],
    ['broken relationship endpoint', doc => {
      doc.root.data.mmMeta.edges[0].to = 'absent'
    }, 'EDGE005', '$.root.data.mmMeta.edges[0].to'],
    ['out-of-bounds Wiki path', doc => {
      doc.root.children[0].data.wikiRefs[0].path = '../secret.md'
    }, 'WIKI002', '$.root.children[0].data.wikiRefs[0]'],
    ['duplicate Wiki heading', doc => {}, 'WIKI005', '$.root.children[0].data.wikiRefs[0]']
  ]
  for (const [name, mutate, rule, jsonPath] of cases) {
    const doc = sample()
    mutate(doc)
    const index = name === 'duplicate Wiki heading'
      ? { chapters: [{ ...chapter, duplicate: true }, { ...chapter, line: 20, duplicate: true }] }
      : { chapters: [chapter] }
    const report = validateMap(doc, { wikiIndex: index })
    assert.ok(report.errors.some(issue => issue.rule === rule && issue.path === jsonPath), name)
  }
})

test('distinguishes missing index, unauthorized source and verified chapter', () => {
  const noIndex = validateMap(sample())
  assert.equal(noIndex.ok, true)
  assert.equal(noIndex.status, 'unverified')
  assert.ok(noIndex.warnings.some(issue => issue.rule === 'WIKI000'))

  const unauthorized = validateMap(sample(), { wikiIndex: { chapters: [] } })
  assert.equal(unauthorized.ok, false)
  assert.equal(unauthorized.status, 'unauthorized')
  assert.ok(unauthorized.errors.some(issue => issue.rule === 'WIKI003'))

  const verified = validateMap(sample(), { wikiIndex: { chapters: [chapter] } })
  assert.equal(verified.status, 'verified')
  assert.equal(verified.wiki.verified, 1)
})

test('does not turn an unavailable Wiki index into unauthorized references', () => {
  const report = validateMap(sample(), { wikiIndex: null })
  assert.equal(report.ok, true)
  assert.equal(report.status, 'unverified')
  assert.equal(report.wiki.indexed, false)
  assert.equal(report.wiki.unauthorized, 0)
  assert.ok(report.warnings.some(issue => issue.rule === 'WIKI000'))
})

test('keeps source data unchanged and reports invalid node fields', () => {
  const doc = sample()
  doc.root.children[1].children = { invalid: true }
  const before = JSON.stringify(doc)
  const report = validateMap(doc, { wikiIndex: { chapters: [chapter] } })
  assert.equal(JSON.stringify(doc), before)
  assert.ok(report.errors.some(issue => issue.rule === 'NODE004'))
})

test('CLI returns non-zero for failures and zero for a verified file without rewriting input', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mind-map-check-'))
  try {
    const bad = sample()
    bad.root.data.mmMeta.edges[0].to = 'absent'
    const badFile = path.join(dir, 'bad.smm')
    const original = JSON.stringify(bad, null, 2) + '\n'
    fs.writeFileSync(badFile, original)
    const failed = spawnSync(process.execPath, ['check.cjs', badFile, '--json'], {
      cwd: here,
      encoding: 'utf8'
    })
    assert.equal(failed.status, 1)
    assert.match(failed.stdout, /EDGE005/)
    assert.equal(fs.readFileSync(badFile, 'utf8'), original)

    const goodFile = path.join(dir, 'good.smm')
    fs.writeFileSync(goodFile, JSON.stringify(sample(), null, 2) + '\n')
    const indexFile = path.join(dir, 'index.json')
    fs.writeFileSync(indexFile, JSON.stringify({ chapters: [chapter] }))
    const passed = spawnSync(process.execPath, ['check.cjs', goodFile, '--wiki-index', indexFile], {
      cwd: here,
      encoding: 'utf8'
    })
    assert.equal(passed.status, 0)
    assert.match(passed.stdout, /已验证/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('CLI treats an unavailable Wiki configuration as unverified', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mind-map-check-config-'))
  try {
    const mapFile = path.join(dir, 'map.smm')
    fs.writeFileSync(mapFile, JSON.stringify(sample(), null, 2) + '\n')
    const configDir = path.join(dir, 'local')
    fs.mkdirSync(path.join(configDir, '.run'), { recursive: true })
    fs.writeFileSync(
      path.join(configDir, '.run', 'local.json'),
      JSON.stringify({ wiki: {} })
    )
    const result = spawnSync(
      process.execPath,
      ['check.cjs', mapFile, '--config-dir', configDir, '--json'],
      { cwd: here, encoding: 'utf8' }
    )
    assert.equal(result.status, 0)
    const report = JSON.parse(result.stdout)
    assert.equal(report.status, 'unverified')
    assert.equal(report.wiki.unauthorized, 0)
    assert.equal(report.errors.length, 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
