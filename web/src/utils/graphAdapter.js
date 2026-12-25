const clone = value => {
  if (typeof structuredClone === 'function') return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

const isObject = value => value && typeof value === 'object' && !Array.isArray(value)

function walk(root, visit, parent = null) {
  if (!isObject(root) || !isObject(root.data)) return
  visit(root, parent)
  for (const child of Array.isArray(root.children) ? root.children : [])
    walk(child, visit, root)
}

function nodeRows(data) {
  const rows = []
  const roots = [data.root, ...(Array.isArray(data.root?.data?.freeNodeTrees) ? data.root.data.freeNodeTrees : [])]
  roots.forEach(root => walk(root, (node, parent) => rows.push({ node, parent, uid: node.data.uid })))
  return rows.filter(row => typeof row.uid === 'string' && row.uid)
}

function makeEdgeId(from, to, index) {
  return `edge-${from}-${to}-${index + 1}`.replace(/[^A-Za-z0-9_.-]/g, '_')
}

function stableLayout(data, edges, previous) {
  const oldNodes = new Map(Array.isArray(previous?.nodes) ? previous.nodes.filter(x => isObject(x) && typeof x.uid === 'string').map(x => [x.uid, x]) : [])
  const oldEdges = new Map(Array.isArray(previous?.edges) ? previous.edges.filter(x => isObject(x) && typeof x.edgeId === 'string').map(x => [x.edgeId, x]) : [])
  const rows = nodeRows(data).sort((a, b) => a.uid.localeCompare(b.uid))
  const nodeData = row => {
    const value = clone(row.node.data)
    if (isObject(value.mmMeta)) delete value.mmMeta.graphLayout
    return value
  }
  const nodes = rows.map((row, index) => {
    const old = oldNodes.get(row.uid)
    if (old && Number.isFinite(old.x) && Number.isFinite(old.y)) return { ...clone(old), uid: row.uid, x: old.x, y: old.y, data: nodeData(row) }
    return { uid: row.uid, x: 160 + (index % 8) * 180, y: 120 + Math.floor(index / 8) * 120, data: nodeData(row) }
  })
  return {
    ...(isObject(previous) ? clone(previous) : {}),
    version: 1,
    nodes,
    edges: edges.map(edge => ({ ...(oldEdges.has(edge.edgeId) ? clone(oldEdges.get(edge.edgeId)) : {}), ...clone(edge), edgeId: edge.edgeId, from: edge.from, to: edge.to }))
  }
}

function diagnosticsFor(data) {
  const errors = []
  if (!isObject(data) || !isObject(data.root) || !isObject(data.root.data)) {
    errors.push({ rule: 'MAP001', severity: 'error', path: '$', message: 'SMM 必须包含 root.data', fix: '提供完整的 .smm JSON' })
    return errors
  }
  const uids = new Set()
  nodeRows(data).forEach(row => {
    if (uids.has(row.uid)) errors.push({ rule: 'UID003', severity: 'error', path: '$.root', message: `UID 重复：${row.uid}`, fix: '为节点提供唯一 UID' })
    uids.add(row.uid)
  })
  const edges = data.root.data.mmMeta?.edges
  if (Array.isArray(edges)) edges.forEach((edge, index) => {
    if (!isObject(edge) || typeof edge.from !== 'string' || typeof edge.to !== 'string') {
      errors.push({ rule: 'EDGE003', severity: 'error', path: `$.root.data.mmMeta.edges[${index}]`, message: '关系必须包含字符串 from 和 to', fix: '修复关系端点' })
    } else if (!uids.has(edge.from) || !uids.has(edge.to)) {
      errors.push({ rule: 'EDGE005', severity: 'error', path: `$.root.data.mmMeta.edges[${index}]`, message: '关系端点不存在', fix: '使用现有节点 UID' })
    }
  })
  return errors
}

export function compileGraphData(input) {
  const data = clone(input)
  const errors = diagnosticsFor(data)
  if (errors.length) return { ok: false, data: null, diagnostics: errors }
  const rootData = data.root.data
  const meta = isObject(rootData.mmMeta) ? rootData.mmMeta : {}
  const diagnostics = []
  let upgraded = false
  let edges
  if (Array.isArray(meta.edges)) {
    const seen = new Set()
    edges = meta.edges.map((edge, index) => {
      const next = { ...edge }
      next.edgeId = typeof next.edgeId === 'string' && next.edgeId ? next.edgeId : makeEdgeId(next.from, next.to, index)
      if (seen.has(next.edgeId)) diagnostics.push({ rule: 'EDGE012', severity: 'error', path: `$.root.data.mmMeta.edges[${index}].edgeId`, message: `edgeId 重复：${next.edgeId}`, fix: '为每条关系提供唯一 edgeId' })
      seen.add(next.edgeId)
      if (!edge.edgeId) upgraded = true
      return next
    })
  } else {
    edges = []
    const pairCounts = new Map()
    for (const row of nodeRows(data)) {
      const targets = Array.isArray(row.node.data.associativeLineTargets) ? row.node.data.associativeLineTargets : []
      for (const target of targets) {
        if (typeof target !== 'string') continue
        const pair = `${row.uid}\u0000${target}`
        const index = pairCounts.get(pair) || 0
        pairCounts.set(pair, index + 1)
        edges.push({ edgeId: makeEdgeId(row.uid, target, index), from: row.uid, to: target, label: row.node.data.associativeLineText?.[target] || '', kind: '-->' })
      }
    }
    if (edges.length) {
      upgraded = true
      const parallel = [...pairCounts.values()].some(count => count > 1)
      diagnostics.push({ rule: 'EDGE011', severity: parallel ? 'error' : 'warning', path: '$.root.data.mmMeta.edges', message: parallel ? '旧 associativeLineTargets 无法无损表达并行关系' : '已从 associativeLineTargets 升级为 mmMeta.edges', fix: '使用 mmMeta.edges 为每条关系提供独立 edgeId' })
    }
  }
  meta.formatVersion ||= 1
  meta.edges = edges
  meta.graphLayout = stableLayout(data, edges, meta.graphLayout)
  rootData.mmMeta = meta
  const finalErrors = diagnostics.filter(item => item.severity === 'error')
  return { ok: finalErrors.length === 0, data: finalErrors.length ? null : data, diagnostics, upgraded }
}

export function createGraphAdapter(mindMap) {
  return {
    compile(data = mindMap.getData(true)) {
      return compileGraphData(data)
    },
    getEdges(data = mindMap.getData(true)) {
      return compileGraphData(data).data?.root?.data?.mmMeta?.edges || []
    },
    updateEdge(edgeId, patch) {
      const result = compileGraphData(mindMap.getData(true))
      if (!result.ok) return result
      const edge = result.data.root.data.mmMeta.edges.find(item => item.edgeId === edgeId)
      if (!edge) return { ok: false, data: null, diagnostics: [{ rule: 'EDGE013', severity: 'error', path: '$.root.data.mmMeta.edges', message: `未找到关系 ${edgeId}`, fix: '使用现有 edgeId' }] }
      Object.assign(edge, patch, { edgeId })
      return result
    }
  }
}
