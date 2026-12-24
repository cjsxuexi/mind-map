import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { config } from './local-files.ts'
import { wikiRequest } from './wiki-server.ts'
import { readRef } from './wiki-ref.ts'
import type { WikiChapterIndex, WikiIndex, ValidationIssue } from './validator.ts'
import type { WikiRef } from './wiki-ref.ts'
import { validateMap } from './validator.ts'

export type Position = { line: number; character: number }
export type Range = { start: Position; end: Position }
export type Location = { uri: string; range: Range }

export type Diagnostic = {
  range: Range
  severity?: 1 | 2 | 3 | 4
  code?: string
  source?: string
  message: string
  data?: { path?: string; uid?: string; fix?: string }
}

export type WikiLocationResolver = {
  resolve(ref: WikiRef): Location[]
}

export type WikiContext = {
  index: WikiIndex | null
  resolver: WikiLocationResolver
}

export type AnalyzeOptions = {
  uri?: string
  wikiIndex?: WikiIndex | null
  wikiResolver?: WikiLocationResolver
  wikiUriFor?: (chapter: WikiChapterIndex) => string | undefined
}

export type JsonToken = {
  path: string
  type: 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null'
  start: number
  end: number
  value?: unknown
}

type JsonProperty = {
  path: string
  key: string
  keyStart: number
  keyEnd: number
  valueStart: number
  valueEnd: number
}

type JsonDocument = {
  value: unknown
  tokens: Map<string, JsonToken>
  properties: Map<string, JsonProperty>
  allTokens: JsonToken[]
}

class JsonParseFailure extends Error {
  readonly offset: number

  constructor(message: string, offset: number) {
    super(message)
    this.offset = offset
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

function pathOf(parts: readonly (string | number)[]) {
  let result = '$'
  for (const part of parts)
    result += typeof part === 'number' ? '[' + part + ']' : '.' + part
  return result
}

class JsonIndexParser {
  private index = 0
  readonly tokens = new Map<string, JsonToken>()
  readonly properties = new Map<string, JsonProperty>()
  readonly allTokens: JsonToken[] = []
  private readonly text: string

  constructor(text: string) {
    this.text = text
  }

  parse(): JsonDocument {
    if (this.text.charCodeAt(0) === 0xfeff) this.index = 1
    this.skipSpace()
    const value = this.parseValue([])
    this.skipSpace()
    if (this.index !== this.text.length)
      this.fail('JSON 后存在多余内容')
    return {
      value,
      tokens: this.tokens,
      properties: this.properties,
      allTokens: this.allTokens
    }
  }

  private parseValue(parts: readonly (string | number)[]): unknown {
    this.skipSpace()
    const start = this.index
    const char = this.text[this.index]
    const path = pathOf(parts)
    let value: unknown
    let type: JsonToken['type']
    if (char === '{') {
      type = 'object'
      value = this.parseObject(parts)
    } else if (char === '[') {
      type = 'array'
      value = this.parseArray(parts)
    } else if (char === '"') {
      type = 'string'
      value = this.parseString()
    } else if (char === '-' || /[0-9]/.test(char || '')) {
      type = 'number'
      value = this.parseNumber()
    } else if (this.text.startsWith('true', this.index)) {
      type = 'boolean'
      value = true
      this.index += 4
    } else if (this.text.startsWith('false', this.index)) {
      type = 'boolean'
      value = false
      this.index += 5
    } else if (this.text.startsWith('null', this.index)) {
      type = 'null'
      value = null
      this.index += 4
    } else {
      this.fail('需要 JSON 值')
    }
    const token: JsonToken = { path, type, start, end: this.index, value }
    this.tokens.set(path, token)
    this.allTokens.push(token)
    return value
  }

  private parseObject(parts: readonly (string | number)[]) {
    const result: Record<string, unknown> = {}
    this.expect('{')
    this.skipSpace()
    if (this.take('}')) return result
    while (true) {
      this.skipSpace()
      if (this.text[this.index] !== '"') this.fail('对象键必须是字符串')
      const keyStart = this.index
      const key = this.parseString()
      const keyEnd = this.index
      this.skipSpace()
      this.expect(':')
      const childParts = [...parts, key]
      this.skipSpace()
      const valueStart = this.index
      const value = this.parseValue(childParts)
      const valueEnd = this.index
      const childPath = pathOf(childParts)
      this.properties.set(childPath, {
        path: childPath,
        key,
        keyStart,
        keyEnd,
        valueStart,
        valueEnd
      })
      result[key] = value
      this.skipSpace()
      if (this.take('}')) break
      this.expect(',')
      this.skipSpace()
      if (this.text[this.index] === '}') this.fail('对象不能以逗号结尾')
    }
    return result
  }

  private parseArray(parts: readonly (string | number)[]) {
    const result: unknown[] = []
    this.expect('[')
    this.skipSpace()
    if (this.take(']')) return result
    let index = 0
    while (true) {
      result.push(this.parseValue([...parts, index]))
      index++
      this.skipSpace()
      if (this.take(']')) break
      this.expect(',')
      this.skipSpace()
      if (this.text[this.index] === ']') this.fail('数组不能以逗号结尾')
    }
    return result
  }

  private parseString() {
    const start = this.index
    this.expect('"')
    while (this.index < this.text.length) {
      const char = this.text[this.index]
      if (char === '"') {
        this.index++
        const raw = this.text.slice(start, this.index)
        try {
          return JSON.parse(raw) as string
        } catch {
          this.fail('字符串转义无效', start)
        }
      }
      if (char === '\\') {
        this.index += 2
        continue
      }
      if ((this.text.charCodeAt(this.index) || 0) < 0x20)
        this.fail('字符串中不能包含控制字符')
      this.index++
    }
    this.fail('字符串未闭合')
  }

  private parseNumber() {
    const start = this.index
    const rest = this.text.slice(this.index)
    const match = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(rest)
    if (!match) this.fail('数字格式无效')
    this.index += match[0].length
    const value = Number(match[0])
    if (!Number.isFinite(value)) this.fail('数字超出范围', start)
    return value
  }

  private skipSpace() {
    while (/[ \t\r\n]/.test(this.text[this.index] || '')) this.index++
  }

  private take(char: string) {
    if (this.text[this.index] !== char) return false
    this.index++
    return true
  }

  private expect(char: string) {
    if (!this.take(char)) this.fail('需要“' + char + '”')
  }

  private fail(message: string, offset = this.index): never {
    throw new JsonParseFailure(message, offset)
  }
}

class LineMap {
  readonly starts: number[] = [0]
  readonly text: string

  constructor(text: string) {
    this.text = text
    for (let index = 0; index < text.length; index++) {
      if (text[index] === '\r') {
        if (text[index + 1] === '\n') index++
        this.starts.push(index + 1)
      } else if (text[index] === '\n') this.starts.push(index + 1)
    }
  }

  position(offset: number): Position {
    const value = Math.max(0, Math.min(offset, this.text.length))
    let low = 0
    let high = this.starts.length
    while (low + 1 < high) {
      const middle = (low + high) >> 1
      if (this.starts[middle] <= value) low = middle
      else high = middle
    }
    return { line: low, character: value - this.starts[low] }
  }

  offset(position: Position): number {
    const line = Math.max(0, Math.min(position.line, this.starts.length - 1))
    const lineStart = this.starts[line]
    const next = this.starts[line + 1] ?? this.text.length
    return Math.max(lineStart, Math.min(lineStart + Math.max(0, position.character), next))
  }
}

function rangeFor(lineMap: LineMap, start: number, end: number): Range {
  return { start: lineMap.position(start), end: lineMap.position(end) }
}

function location(uri: string, lineMap: LineMap, start: number, end: number): Location {
  return { uri, range: rangeFor(lineMap, start, end) }
}

function issueSeverity(issue: ValidationIssue): 1 | 2 | 3 {
  return issue.severity === 'error' ? 1 : issue.severity === 'warning' ? 2 : 3
}

function tokenForPath(document: JsonDocument, pathName: string) {
  return document.tokens.get(pathName)
}

function rangeForPath(document: JsonDocument, lineMap: LineMap, pathName: string): Range {
  const exact = tokenForPath(document, pathName)
  if (exact) return rangeFor(lineMap, exact.start, exact.end)
  const property = document.properties.get(pathName)
  if (property) return rangeFor(lineMap, property.valueStart, property.valueEnd)
  let current = pathName
  while (current.length > 1) {
    const dot = current.lastIndexOf('.')
    const bracket = current.lastIndexOf('[')
    const cut = Math.max(dot, bracket)
    if (cut < 0) break
    current = current.slice(0, cut)
    const parent = tokenForPath(document, current)
    if (parent) return rangeFor(lineMap, parent.start, parent.end)
  }
  return rangeFor(lineMap, 0, 0)
}

function diagnosticsFor(
  document: JsonDocument,
  lineMap: LineMap,
  uri: string,
  issues: readonly ValidationIssue[]
): Diagnostic[] {
  return issues.map(issue => ({
    range: rangeForPath(document, lineMap, issue.path),
    severity: issueSeverity(issue),
    code: issue.rule,
    source: 'mind-map',
    message: issue.fix ? issue.message + ' · 修复建议：' + issue.fix : issue.message,
    data: { path: issue.path, ...(issue.uid ? { uid: issue.uid } : {}), fix: issue.fix }
  }))
}

function parseDiagnostic(text: string, lineMap: LineMap, error: JsonParseFailure): Diagnostic {
  const range = rangeFor(lineMap, error.offset, Math.min(text.length, error.offset + 1))
  return {
    range,
    severity: 1,
    code: 'MAP000',
    source: 'mind-map',
    message: 'JSON 解析失败 · ' + error.message + ' · 修复建议：修复 JSON 语法后重新校验',
    data: { path: '$', fix: '修复 JSON 语法后重新校验' }
  }
}

type NodeEntry = {
  uid: string
  path: string
  title: string
  definition: JsonToken
}

type ReferenceEntry = {
  uid: string
  token: JsonToken
  path: string
  incoming: boolean
}

type WikiEntry = {
  ref: WikiRef
  heading: JsonToken
}

type SmmIndex = {
  nodes: NodeEntry[]
  definitions: Map<string, NodeEntry[]>
  references: ReferenceEntry[]
  wikiEntries: WikiEntry[]
}

function stringToken(document: JsonDocument, parts: readonly (string | number)[]) {
  const token = document.tokens.get(pathOf(parts))
  return token?.type === 'string' ? token : undefined
}

function buildIndex(value: unknown, document: JsonDocument): SmmIndex {
  const nodes: NodeEntry[] = []
  const definitions = new Map<string, NodeEntry[]>()
  const references: ReferenceEntry[] = []
  const wikiEntries: WikiEntry[] = []
  const addDefinition = (uid: unknown, parts: readonly (string | number)[], path: string, title = '') => {
    if (typeof uid !== 'string' || !uid) return
    const definition = stringToken(document, parts)
    if (!definition) return
    const row = { uid, path, title, definition }
    nodes.push(row)
    definitions.set(uid, [...(definitions.get(uid) || []), row])
  }
  const addReference = (uid: unknown, parts: readonly (string | number)[], incoming: boolean) => {
    if (typeof uid !== 'string' || !uid) return
    const token = stringToken(document, parts)
    if (token) references.push({ uid, token, path: pathOf(parts), incoming })
  }
  const visitNode = (node: unknown, parts: readonly (string | number)[]) => {
    if (!isRecord(node) || !isRecord(node.data)) return
    const data = node.data
    const dataParts = [...parts, 'data']
    const title = typeof data.text === 'string' ? data.text.replace(/<[^>]*>/g, '').trim() : ''
    addDefinition(data.uid, [...dataParts, 'uid'], pathOf(parts), title)
    if (isRecord(data.generalization))
      addDefinition(data.generalization.uid, [...dataParts, 'generalization', 'uid'], pathOf(parts), String(data.generalization.text || ''))
    if (Array.isArray(data.generalization))
      data.generalization.forEach((item, index) => {
        if (isRecord(item))
          addDefinition(item.uid, [...dataParts, 'generalization', index, 'uid'], pathOf(parts), String(item.text || ''))
      })
    if (typeof data.nodeLink === 'string')
      addReference(data.nodeLink, [...dataParts, 'nodeLink'], false)
    if (Array.isArray(data.associativeLineTargets))
      data.associativeLineTargets.forEach((target, index) =>
        addReference(target, [...dataParts, 'associativeLineTargets', index], true)
      )
    if (isRecord(data.incoming) && typeof data.incoming.from === 'string')
      addReference(data.incoming.from, [...dataParts, 'incoming', 'from'], false)
    if (Array.isArray(data.wikiRefs))
      data.wikiRefs.forEach((raw, index) => {
        try {
          const ref = readRef(raw)
          const heading = stringToken(document, [...dataParts, 'wikiRefs', index, 'heading'])
          if (heading) wikiEntries.push({ ref, heading })
        } catch {}
      })
    if (Array.isArray(node.children))
      node.children.forEach((child, index) => visitNode(child, [...parts, 'children', index]))
  }
  if (isRecord(value) && isRecord(value.root)) {
    visitNode(value.root, ['root'])
    const free = (value.root.data as Record<string, unknown>).freeNodeTrees
    if (Array.isArray(free)) free.forEach((tree, index) => visitNode(tree, ['root', 'data', 'freeNodeTrees', index]))
    const meta = (value.root.data as Record<string, unknown>).mmMeta
    if (isRecord(meta) && Array.isArray(meta.edges))
      meta.edges.forEach((edge, index) => {
        if (!isRecord(edge)) return
        if (typeof edge.from === 'string')
          addReference(edge.from, ['root', 'data', 'mmMeta', 'edges', index, 'from'], false)
        if (typeof edge.to === 'string')
          addReference(edge.to, ['root', 'data', 'mmMeta', 'edges', index, 'to'], true)
      })
  }
  return { nodes, definitions, references, wikiEntries }
}

function tokenContains(token: JsonToken, offset: number) {
  return token.start <= offset && offset <= token.end
}

function targetAt(index: SmmIndex, offset: number) {
  const wiki = index.wikiEntries.find(row => tokenContains(row.heading, offset))
  if (wiki) return { kind: 'wiki' as const, value: wiki }
  const reference = index.references.find(row => tokenContains(row.token, offset))
  if (reference) return { kind: 'uid' as const, value: reference.uid }
  const definition = index.nodes.find(row => tokenContains(row.definition, offset))
  if (definition) return { kind: 'uid' as const, value: definition.uid }
  return undefined
}

function wikiLocations(ref: WikiRef, context: AnalyzeOptions) {
  if (context.wikiResolver) {
    try {
      return context.wikiResolver.resolve(ref)
    } catch {
      return []
    }
  }
  const chapters = context.wikiIndex?.chapters.filter(
    chapter =>
      chapter.repo === ref.repo &&
      chapter.version === ref.version &&
      chapter.path === ref.path &&
      chapter.heading === ref.heading
  ) || []
  return chapters.flatMap(chapter => {
    try {
      return contextWikiLocation(chapter, context)
    } catch {
      return []
    }
  })
}

function contextWikiLocation(chapter: WikiChapterIndex, context: AnalyzeOptions): Location[] {
  const uri = context.wikiUriFor?.(chapter)
  return uri ? [{ uri, range: { start: { line: Math.max(0, (chapter.line || 1) - 1), character: 0 }, end: { line: Math.max(0, (chapter.line || 1) - 1), character: 0 } } }] : []
}

export type Analysis = {
  uri: string
  text: string
  lineMap: LineMap
  document?: JsonDocument
  value?: unknown
  index: SmmIndex
  diagnostics: Diagnostic[]
  report?: ReturnType<typeof validateMap>
  parseError?: string
  wikiIndex?: WikiIndex | null
  wikiResolver?: WikiLocationResolver
  wikiUriFor?: (chapter: WikiChapterIndex) => string | undefined
}

export function analyzeDocument(text: string, options: AnalyzeOptions = {}): Analysis {
  const uri = options.uri || 'file:///untitled.smm'
  const lineMap = new LineMap(text)
  try {
    const document = new JsonIndexParser(text).parse()
    const report = validateMap(document.value, { wikiIndex: options.wikiIndex })
    return {
      uri,
      text,
      lineMap,
      document,
      value: document.value,
      index: buildIndex(document.value, document),
      diagnostics: diagnosticsFor(document, lineMap, uri, report.issues),
      report,
      wikiIndex: options.wikiIndex,
      wikiResolver: options.wikiResolver,
      wikiUriFor: options.wikiUriFor
    }
  } catch (error) {
    const parseError = error instanceof JsonParseFailure ? error : new JsonParseFailure(String(error), 0)
    return {
      uri,
      text,
      lineMap,
      index: { nodes: [], definitions: new Map(), references: [], wikiEntries: [] },
      diagnostics: [parseDiagnostic(text, lineMap, parseError)],
      parseError: parseError.message
    }
  }
}

export function definitionsAt(analysis: Analysis, position: Position): Location[] {
  if (!analysis.document) return []
  const target = targetAt(analysis.index, analysis.lineMap.offset(position))
  if (!target) return []
  if (target.kind === 'wiki') return wikiLocations(target.value.ref, analysis)
  return (analysis.index.definitions.get(target.value) || []).map(row =>
    location(analysis.uri, analysis.lineMap, row.definition.start, row.definition.end)
  )
}

export function referencesAt(analysis: Analysis, position: Position, includeDeclaration = false): Location[] {
  if (!analysis.document) return []
  const target = targetAt(analysis.index, analysis.lineMap.offset(position))
  if (!target || target.kind === 'wiki') return []
  const rows = analysis.index.references
    .filter(row => row.uid === target.value)
    .map(row => location(analysis.uri, analysis.lineMap, row.token.start, row.token.end))
  if (!includeDeclaration) return rows
  const definitions = (analysis.index.definitions.get(target.value) || []).map(row =>
    location(analysis.uri, analysis.lineMap, row.definition.start, row.definition.end)
  )
  return [...definitions, ...rows]
}

export function incomingEdgesAt(analysis: Analysis, position: Position, uid?: string): Location[] {
  if (!analysis.document) return []
  const target = uid || (() => {
    const hit = targetAt(analysis.index, analysis.lineMap.offset(position))
    return hit?.kind === 'uid' ? hit.value : undefined
  })()
  if (!target) return []
  return analysis.index.references
    .filter(row => row.uid === target && row.incoming)
    .map(row => location(analysis.uri, analysis.lineMap, row.token.start, row.token.end))
}

export function hoverAt(analysis: Analysis, position: Position) {
  if (!analysis.document) return null
  const offset = analysis.lineMap.offset(position)
  const target = targetAt(analysis.index, offset)
  if (!target) return null
  if (target.kind === 'wiki') {
    return {
      range: rangeFor(analysis.lineMap, target.value.heading.start, target.value.heading.end),
      contents: { kind: 'markdown' as const, value: `Wiki 标题\n\n\`${target.value.ref.heading}\`\n\n${target.value.ref.repo}/${target.value.ref.path}` }
    }
  }
  const rows = analysis.index.definitions.get(target.value) || []
  const row = rows[0]
  const related = analysis.diagnostics.filter(item => item.data?.uid === target.value)
  return {
    range: row ? rangeFor(analysis.lineMap, row.definition.start, row.definition.end) : undefined,
    contents: {
      kind: 'markdown' as const,
      value:
        `UID \`${target.value}\`\n\n` +
        (row ? `节点路径 \`${row.path}\`\n\n` : '') +
        (related.length ? related.map(item => `${item.code || '诊断'}：${item.message}`).join('\n\n') : '未发现该 UID 的结构诊断')
    }
  }
}

function sourcePath(root: string, ref: WikiRef) {
  const target = path.resolve(root, ref.path)
  const actual = fs.realpathSync.native(target)
  const realRoot = fs.realpathSync.native(root)
  if (actual !== target || !actual.startsWith(realRoot + path.sep)) return undefined
  return actual
}

export function loadWikiContext(configDir: string): WikiContext {
  const empty: WikiContext = { index: null, resolver: { resolve: () => [] } }
  try {
    const settings = config(configDir)
    if (!Array.isArray(settings.wiki) || !settings.wiki.length) return empty
    const sources = settings.wiki
    const index = wikiRequest(sources, { action: 'index' }) as WikiIndex
    return {
      index,
      resolver: {
        resolve(ref) {
          const source = sources.find((item: any) => item?.repo === ref.repo && item?.version === ref.version)
          if (!source || !Array.isArray(source.files) || !source.files.includes(ref.path) || typeof source.root !== 'string') return []
          try {
            const filename = sourcePath(source.root, ref)
            if (!filename) return []
            const text = fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, '')
            const lines = text.split(/\r?\n/)
            return index.chapters
              .filter(chapter => chapter.repo === ref.repo && chapter.version === ref.version && chapter.path === ref.path && chapter.heading === ref.heading)
              .map(chapter => {
                const line = Math.max(0, (chapter.line || 1) - 1)
                const end = lines[line]?.length || 0
                return { uri: pathToFileURL(filename).href, range: { start: { line, character: 0 }, end: { line, character: end } } }
              })
          } catch {
            return []
          }
        }
      }
    }
  } catch {
    return empty
  }
}

type TextDocumentIdentifier = { uri: string; version?: number; text?: string }
type LanguageServerOptions = {
  root?: string
  configDir?: string
  wikiContext?: WikiContext
}

function pathFromUri(uri: string) {
  try {
    return fileURLToPath(uri)
  } catch {
    return undefined
  }
}

function applyChanges(text: string, changes: any[]) {
  let result = text
  for (const change of changes) {
    if (!change.range) {
      result = typeof change.text === 'string' ? change.text : result
      continue
    }
    const map = new LineMap(result)
    const start = map.offset(change.range.start)
    const end = map.offset(change.range.end)
    result = result.slice(0, start) + String(change.text || '') + result.slice(end)
  }
  return result
}

export class SmmLanguageServer {
  private readonly documents = new Map<string, { text: string; version?: number }>()
  private context: WikiContext = { index: null, resolver: { resolve: () => [] } }
  private output?: NodeJS.WritableStream
  private input?: NodeJS.ReadableStream
  private buffer = Buffer.alloc(0)
  private root?: string
  private readonly options: LanguageServerOptions

  constructor(options: LanguageServerOptions = {}) {
    this.options = options
    this.root = options.root
    if (options.wikiContext) this.context = options.wikiContext
  }

  private configDir() {
    if (this.options.configDir) return this.options.configDir
    if (this.root && fs.existsSync(path.join(this.root, '.run', 'local.json'))) return this.root
    if (this.root && fs.existsSync(path.join(this.root, 'web/local/.run/local.json'))) return path.join(this.root, 'web/local')
    return process.cwd()
  }

  private loadContext() {
    if (!this.options.wikiContext) this.context = loadWikiContext(this.configDir())
  }

  private analysis(uri: string, inlineText?: string) {
    const doc = this.documents.get(uri)
    const text = inlineText ?? doc?.text
    if (text === undefined) return undefined
    return analyzeDocument(text, { uri, wikiIndex: this.context.index, wikiResolver: this.context.resolver })
  }

  private notify(method: string, params: unknown) {
    if (!this.output) return
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', method, params }), 'utf8')
    this.output.write(`Content-Length: ${body.length}\r\n\r\n`)
    this.output.write(body)
  }

  private publish(uri: string, analysis: Analysis) {
    this.notify('textDocument/publishDiagnostics', {
      uri,
      version: this.documents.get(uri)?.version,
      diagnostics: analysis.diagnostics
    })
  }

  async handleRequest(method: string, params: any = {}): Promise<any> {
    if (method === 'initialize') {
      const rootUri = params.rootUri || params.workspaceFolders?.[0]?.uri
      if (typeof rootUri === 'string') this.root = pathFromUri(rootUri) || this.root
      this.loadContext()
      return {
        capabilities: {
          textDocumentSync: { openClose: true, change: 1, save: { includeText: true } },
          definitionProvider: true,
          referencesProvider: true,
          hoverProvider: true,
          diagnosticProvider: { interFileDependencies: false, workspaceDiagnostics: false }
        },
        serverInfo: { name: 'mind-map-smm', version: '1' }
      }
    }
    if (method === 'shutdown') return null
    if (method === 'exit') {
      if (this.input) (this.input as any).destroy?.()
      return null
    }
    if (method === 'initialized' || method === 'workspace/didChangeConfiguration') return null
    if (method === 'textDocument/didOpen') {
      const document = params.textDocument as TextDocumentIdentifier
      this.documents.set(document.uri, { text: document.text || '', version: document.version })
      this.publish(document.uri, this.analysis(document.uri) as Analysis)
      return null
    }
    if (method === 'textDocument/didChange') {
      const document = params.textDocument as TextDocumentIdentifier
      const previous = this.documents.get(document.uri)?.text || ''
      this.documents.set(document.uri, { text: applyChanges(previous, params.contentChanges || []), version: document.version })
      this.publish(document.uri, this.analysis(document.uri) as Analysis)
      return null
    }
    if (method === 'textDocument/didSave') {
      const document = params.textDocument as TextDocumentIdentifier
      if (typeof params.text === 'string') this.documents.set(document.uri, { text: params.text, version: document.version })
      const current = this.analysis(document.uri)
      if (current) this.publish(document.uri, current)
      return null
    }
    if (method === 'textDocument/didClose') {
      const document = params.textDocument as TextDocumentIdentifier
      this.documents.delete(document.uri)
      this.notify('textDocument/publishDiagnostics', { uri: document.uri, diagnostics: [] })
      return null
    }
    if (method === 'textDocument/diagnostic') {
      const document = params.textDocument as TextDocumentIdentifier
      const current = this.analysis(document.uri)
      return { kind: 'full', items: current?.diagnostics || [] }
    }
    if (method === 'textDocument/definition') {
      const document = params.textDocument as TextDocumentIdentifier
      const current = this.analysis(document.uri)
      return current ? definitionsAt(current, params.position) : []
    }
    if (method === 'textDocument/references') {
      const document = params.textDocument as TextDocumentIdentifier
      const current = this.analysis(document.uri)
      return current ? referencesAt(current, params.position, !!params.context?.includeDeclaration) : []
    }
    if (method === 'mindMap/incomingEdges') {
      const document = params.textDocument as TextDocumentIdentifier
      const current = this.analysis(document.uri)
      return current ? incomingEdgesAt(current, params.position || { line: 0, character: 0 }, params.uid) : []
    }
    if (method === 'textDocument/hover') {
      const document = params.textDocument as TextDocumentIdentifier
      const current = this.analysis(document.uri)
      return current ? hoverAt(current, params.position) : null
    }
    throw new Error('Unsupported method ' + method)
  }

  async start(input: NodeJS.ReadableStream = process.stdin, output: NodeJS.WritableStream = process.stdout) {
    this.input = input
    this.output = output
    input.on('data', chunk => this.accept(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))))
    input.on('end', () => undefined)
    return this
  }

  private accept(chunk: Buffer) {
    this.buffer = Buffer.concat([this.buffer, chunk])
    while (true) {
      const headerEnd = this.buffer.indexOf(Buffer.from('\r\n\r\n'))
      if (headerEnd < 0) return
      const header = this.buffer.slice(0, headerEnd).toString('ascii')
      const match = /Content-Length:\s*(\d+)/i.exec(header)
      if (!match) {
        this.buffer = this.buffer.slice(headerEnd + 4)
        continue
      }
      const length = Number(match[1])
      const bodyStart = headerEnd + 4
      if (this.buffer.length < bodyStart + length) return
      const body = this.buffer.slice(bodyStart, bodyStart + length).toString('utf8')
      this.buffer = this.buffer.slice(bodyStart + length)
      let message: any
      try {
        message = JSON.parse(body)
      } catch {
        continue
      }
      void this.dispatch(message)
    }
  }

  private async dispatch(message: any) {
    try {
      const result = await this.handleRequest(message.method, message.params)
      if (message.id !== undefined) this.notifyResult(message.id, result)
    } catch (error) {
      if (message.id !== undefined) this.notifyResult(message.id, null, -32603, error instanceof Error ? error.message : String(error))
    }
  }

  private notifyResult(id: string | number, result: unknown, code?: number, message?: string) {
    if (!this.output) return
    const response = code === undefined
      ? { jsonrpc: '2.0', id, result }
      : { jsonrpc: '2.0', id, error: { code, message } }
    const body = Buffer.from(JSON.stringify(response), 'utf8')
    this.output.write(`Content-Length: ${body.length}\r\n\r\n`)
    this.output.write(body)
  }
}

export function createLanguageServer(options: LanguageServerOptions = {}) {
  return new SmmLanguageServer(options)
}
