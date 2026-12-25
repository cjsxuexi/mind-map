import { validateMap } from './validator.ts'
import { indexMap, rows } from './model.mjs'

export type GraphEdge = Record<string, unknown> & {
  edgeId: string
  from: string
  to: string
  label?: string
  kind?: '-->' | '-.->' | '<-->'
}

export type GraphLayoutNode = Record<string, unknown> & {
  uid: string
  x: number
  y: number
}

export type GraphLayoutEdge = Record<string, unknown> & {
  edgeId: string
  from: string
  to: string
}

export type GraphLayout = Record<string, unknown> & {
  version: 1
  nodes: GraphLayoutNode[]
  edges: GraphLayoutEdge[]
}

export type CompileDiagnostic = {
  rule: string
  severity: 'error' | 'warning'
  message: string
  path: string
  fix: string
}

export type CompileResult = {
  ok: boolean
  doc?: any
  report: ReturnType<typeof validateMap>
  diagnostics: CompileDiagnostic[]
  upgraded: boolean
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const clone = <T>(value: T): T => structuredClone(value)

function hash(value: string) {
  let result = 2166136261
  for (let i = 0; i < value.length; i++) {
    result ^= value.charCodeAt(i)
    result = Math.imul(result, 16777619)
  }
  return result >>> 0
}

function edgeId(from: string, to: string, index: number) {
  return `edge-${from}-${to}-${index + 1}`.replace(/[^A-Za-z0-9_.-]/g, '_')
}

function legacyEdges(doc: any) {
  const byPair = new Map<string, number>()
  const edges: GraphEdge[] = []
  let duplicatePair = false
  for (const row of rows(doc)) {
    const data = row.node.data || {}
    const targets = Array.isArray(data.associativeLineTargets)
      ? data.associativeLineTargets
      : []
    for (const target of targets) {
      if (typeof target !== 'string') continue
      const pair = `${row.uid}\u0000${target}`
      const ordinal = byPair.get(pair) || 0
      if (ordinal > 0) duplicatePair = true
      byPair.set(pair, ordinal + 1)
      edges.push({
        edgeId: edgeId(row.uid, target, ordinal),
        from: row.uid,
        to: target,
        label:
          typeof data.associativeLineText?.[target] === 'string'
            ? data.associativeLineText[target]
            : '',
        kind: '-->'
      })
    }
  }
  return { edges, duplicatePair }
}

function existingLayout(meta: Record<string, unknown>) {
  const value = meta.graphLayout
  if (!isRecord(value)) return { nodes: new Map(), edges: new Map() }
  const nodes = Array.isArray(value.nodes)
    ? value.nodes.filter(isRecord).filter(x => typeof x.uid === 'string')
    : []
  const edges = Array.isArray(value.edges)
    ? value.edges.filter(isRecord).filter(x => typeof x.edgeId === 'string')
    : []
  return {
    nodes: new Map(nodes.map(node => [node.uid as string, node])),
    edges: new Map(edges.map(edge => [edge.edgeId as string, edge]))
  }
}

function layoutFor(doc: any, edges: GraphEdge[], meta: Record<string, unknown>): GraphLayout {
  const previous = existingLayout(meta)
  const allRows = rows(doc).sort((a, b) => a.uid.localeCompare(b.uid))
  const byUid = new Map(allRows.map(row => [row.uid, row]))
  const nodeData = (row: { node: { data: Record<string, unknown> } }) => {
    const value = clone(row.node.data)
    if (isRecord(value.mmMeta)) delete value.mmMeta.graphLayout
    return value
  }
  const linked = new Map<string, Set<string>>()
  for (const edge of edges) {
    const from = linked.get(edge.from) || new Set<string>()
    const to = linked.get(edge.to) || new Set<string>()
    from.add(edge.to)
    to.add(edge.from)
    linked.set(edge.from, from)
    linked.set(edge.to, to)
  }
  const nodes: GraphLayoutNode[] = allRows.map((row, index) => {
    const old = previous.nodes.get(row.uid)
    if (old && Number.isFinite(old.x) && Number.isFinite(old.y))
      return { ...clone(old), uid: row.uid, x: Number(old.x), y: Number(old.y), data: nodeData(row) }
    const neighbors = linked.get(row.uid)?.size || 0
    const seed = hash(row.uid)
    const column = index % 8
    const level = Math.floor(index / 8)
    return {
      uid: row.uid,
      x: 160 + column * 180 + (seed % 29),
      y: 120 + level * 120 + (neighbors % 5) * 9,
      data: nodeData(row)
    }
  })
  const edgeRows: GraphLayoutEdge[] = edges.map(edge => {
    const old = previous.edges.get(edge.edgeId)
    return {
      ...(old ? clone(old) : {}),
      ...clone(edge),
      edgeId: edge.edgeId,
      from: edge.from,
      to: edge.to
    }
  })
  return {
    ...(isRecord(meta.graphLayout) ? clone(meta.graphLayout) : {}),
    version: 1,
    nodes,
    edges: edgeRows
  }
}

function reportWithDiagnostics(report: ReturnType<typeof validateMap>, diagnostics: CompileDiagnostic[]) {
  const issues = [...report.issues, ...diagnostics]
  const errors = issues.filter(issue => issue.severity === 'error')
  const warnings = issues.filter(issue => issue.severity === 'warning')
  return {
    ...report,
    ok: errors.length === 0,
    status: errors.length ? 'invalid' as const : report.status,
    errors,
    warnings,
    issues
  }
}

/**
 * Compile a complete SMM document without mutating the input. The returned
 * document is safe to save only when ok is true.
 */
export function compileGraph(input: unknown, options: { wikiIndex?: unknown } = {}): CompileResult {
  const report = validateMap(input, options as any)
  if (!report.ok || !isRecord(input)) {
    return { ok: false, report, diagnostics: [], upgraded: false }
  }
  const doc = clone(input) as any
  const data = doc.root.data as Record<string, unknown>
  const meta = (isRecord(data.mmMeta) ? data.mmMeta : {}) as Record<string, unknown>
  const diagnostics: CompileDiagnostic[] = []
  let upgraded = false
  let edges: GraphEdge[]

  if (Array.isArray(meta.edges)) {
    edges = meta.edges.map((raw, index) => {
      const value = { ...(raw as Record<string, unknown>) } as GraphEdge
      if (typeof value.edgeId !== 'string' || !value.edgeId) {
        value.edgeId = edgeId(String(value.from), String(value.to), index)
        upgraded = true
      }
      return value
    })
  } else {
    const legacy = legacyEdges(doc)
    edges = legacy.edges
    if (legacy.edges.length) {
      meta.edges = edges
      upgraded = true
      diagnostics.push({
        rule: 'EDGE011',
        severity: legacy.duplicatePair ? 'error' : 'warning',
        message: legacy.duplicatePair
          ? '旧 associativeLineTargets 无法无损区分同一对端点的并行关系'
          : '已从 associativeLineTargets 升级为 mmMeta.edges，后续关系以 edges 为准',
        path: '$.root.data.mmMeta.edges',
        fix: legacy.duplicatePair
          ? '在 mmMeta.edges 中为每条并行关系提供独立 edgeId、标签和布局后再编译'
          : '保存编译结果以固定 edgeId，并在编辑器中使用关系图适配层'
      })
    } else {
      edges = []
    }
  }

  const seen = new Set<string>()
  edges.forEach((edge, index) => {
    if (seen.has(edge.edgeId)) {
      diagnostics.push({
        rule: 'EDGE012',
        severity: 'error',
        message: `edgeId 重复：${edge.edgeId}`,
        path: `$.root.data.mmMeta.edges[${index}].edgeId`,
        fix: '为每条关系提供唯一 edgeId'
      })
    }
    seen.add(edge.edgeId)
  })
  meta.edges = edges
  meta.graphLayout = layoutFor(doc, edges, meta)
  data.mmMeta = meta
  const finalReport = reportWithDiagnostics(report, diagnostics)
  if (!finalReport.ok)
    return { ok: false, report: finalReport, diagnostics, upgraded }
  return { ok: true, doc, report: finalReport, diagnostics, upgraded }
}

export function edgeIndex(doc: any) {
  const edges = doc?.root?.data?.mmMeta?.edges
  return Array.isArray(edges)
    ? new Map(edges.filter(isRecord).map(edge => [edge.edgeId, edge]))
    : new Map()
}

export function updateGraphEdge(doc: any, id: string, patch: Record<string, unknown>) {
  const copy = clone(doc)
  const edge = edgeIndex(copy).get(id)
  if (!edge) throw Error(`未找到关系 edgeId ${id}`)
  Object.assign(edge, patch, { edgeId: id })
  return copy
}

export function addGraphEdge(doc: any, edge: Record<string, unknown>) {
  const copy = clone(doc)
  const list = copy.root.data.mmMeta.edges
  if (!Array.isArray(list)) throw Error('当前导图没有可编辑的 mmMeta.edges')
  const next = { ...edge }
  if (typeof next.edgeId !== 'string' || !next.edgeId)
    next.edgeId = edgeId(String(next.from), String(next.to), list.length)
  if (list.some((item: any) => item.edgeId === next.edgeId))
    throw Error(`edgeId 已存在 ${next.edgeId}`)
  list.push(next)
  return copy
}

export function removeGraphEdge(doc: any, id: string) {
  const copy = clone(doc)
  const list = copy.root.data.mmMeta.edges
  if (!Array.isArray(list)) throw Error('当前导图没有可编辑的 mmMeta.edges')
  const index = list.findIndex((item: any) => item.edgeId === id)
  if (index < 0) throw Error(`未找到关系 edgeId ${id}`)
  list.splice(index, 1)
  return copy
}
