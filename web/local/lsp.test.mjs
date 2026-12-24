import test from 'node:test'
import assert from 'node:assert/strict'
import {
  analyzeDocument,
  definitionsAt,
  referencesAt,
  incomingEdgesAt,
  createLanguageServer
} from './lsp.ts'

function sample() {
  return {
    root: {
      data: {
        uid: '根🌟',
        text: '系统 🧭',
        mmMeta: {
          formatVersion: 1,
          mapId: 'demo',
          edges: [{ from: '根🌟', to: '子🌿', label: '调用' }]
        }
      },
      children: [
        { data: { uid: '子🌿', text: '处理器' }, children: [] }
      ]
    }
  }
}

function positionOf(text, value, from = 0) {
  const offset = text.indexOf(value, from)
  assert.notEqual(offset, -1, `missing ${value}`)
  const starts = text.slice(0, offset).split('\n')
  return { line: starts.length - 1, character: starts.at(-1).length + 1 }
}

test('reports an unsaved broken edge without changing the buffer', () => {
  const value = sample()
  value.root.data.mmMeta.edges[0].to = '不存在'
  const text = JSON.stringify(value, null, 2) + '\n'
  const before = text
  const analysis = analyzeDocument(text, { uri: 'file:///draft.smm' })
  assert.equal(text, before)
  assert.equal(analysis.diagnostics.some(item => item.code === 'EDGE005'), true)
  const edge = analysis.diagnostics.find(item => item.code === 'EDGE005')
  assert.equal(edge.data.path, '$.root.data.mmMeta.edges[0].to')
})

test('keeps UTF-16 positions for Chinese and emoji and resolves UID definitions', () => {
  const text = JSON.stringify(sample(), null, 2) + '\n'
  const analysis = analyzeDocument(text, { uri: 'file:///中文🌏.smm' })
  const referenceOffset = text.lastIndexOf('"子🌿"') + 2
  const definition = definitionsAt(analysis, analysis.lineMap.position(referenceOffset))
  assert.equal(definition.length, 1)
  assert.equal(definition[0].uri, 'file:///中文🌏.smm')
  assert.equal(definition[0].range.start.line > 0, true)
  const lineStart = text.lastIndexOf('\n', referenceOffset - 1) + 1
  assert.equal(definition[0].range.start.character, referenceOffset - 2 - lineStart)
})

test('finds all UID references and only inbound edge targets', () => {
  const text = JSON.stringify(sample(), null, 2) + '\n'
  const analysis = analyzeDocument(text)
  const definitionOffset = text.indexOf('"子🌿"') + 2
  const position = analysis.lineMap.position(definitionOffset)
  const refs = referencesAt(analysis, position)
  assert.equal(refs.length, 1)
  const incoming = incomingEdgesAt(analysis, position)
  assert.equal(incoming.length, 1)
  assert.equal(incoming[0].range.start.line, refs[0].range.start.line)
})

test('resolves a Wiki heading through an authorized resolver', () => {
  const value = sample()
  value.root.children[0].data.wikiRefs = [{
    repo: 'wiki',
    path: '领域/架构.md',
    heading: '系统 🧭',
    version: 'review-1'
  }]
  const text = JSON.stringify(value, null, 2) + '\n'
  const target = { uri: 'file:///wiki/领域/架构.md', range: { start: { line: 8, character: 0 }, end: { line: 8, character: 12 } } }
  const analysis = analyzeDocument(text, {
    wikiIndex: { chapters: [{ ...value.root.children[0].data.wikiRefs[0], line: 9, duplicate: false }] },
    wikiResolver: { resolve: () => [target] }
  })
  const heading = text.lastIndexOf('"系统 🧭"') + 2
  const locations = definitionsAt(analysis, analysis.lineMap.position(heading))
  assert.deepEqual(locations, [target])
})

test('returns MAP000 for incomplete JSON and does not retain prior diagnostics', () => {
  const valid = analyzeDocument(JSON.stringify(sample()))
  assert.equal(valid.diagnostics.some(item => item.code === 'MAP000'), false)
  const incomplete = analyzeDocument('{"root":{"data":')
  assert.deepEqual(incomplete.diagnostics.map(item => item.code), ['MAP000'])
  assert.equal(incomplete.index.references.length, 0)
})

test('language server publishes diagnostics for the current unsaved document and falls back without Wiki', async () => {
  const chunks = []
  const output = { write(chunk) { chunks.push(Buffer.from(chunk)); return true } }
  const server = createLanguageServer({ wikiContext: { index: null, resolver: { resolve: () => [] } } })
  await server.start({ on() {}, destroy() {} }, output)
  const value = sample()
  value.root.data.mmMeta.edges[0].to = 'missing'
  await server.handleRequest('textDocument/didOpen', {
    textDocument: { uri: 'file:///draft.smm', version: 1, text: JSON.stringify(value) }
  })
  const report = await server.handleRequest('textDocument/diagnostic', {
    textDocument: { uri: 'file:///draft.smm' }
  })
  assert.equal(report.items.some(item => item.code === 'EDGE005'), true)
  assert.equal(chunks.join('').includes('textDocument/publishDiagnostics'), true)
})
