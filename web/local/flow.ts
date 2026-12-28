import { connections, indexMap, meta } from './model.mjs'
import type { Edge, NodeIndex } from './layout.ts'

export type FlowShape = 'diamond' | 'compact-diamond' | 'rounded-rectangle'

const shapes: readonly FlowShape[] = [
  'diamond',
  'compact-diamond',
  'rounded-rectangle'
]

export function isFlowShape(value: unknown): value is FlowShape {
  return typeof value === 'string' && shapes.includes(value as FlowShape)
}

export function flowShape(data: Record<string, unknown>): FlowShape {
  if (isFlowShape(data.flowShape)) return data.flowShape
  if (data.shape === 'diamond') return 'diamond'
  if (data.shape === 'roundedRectangle') return 'rounded-rectangle'
  return data.role === 'decision' ? 'compact-diamond' : 'rounded-rectangle'
}

// Keep standard SMM shape values in the file. The compact variant is an
// extension understood by the local flow renderer and falls back to a normal
// diamond in the original editor.
export function setFlowShape(
  data: Record<string, unknown>,
  shape: FlowShape
) {
  data.flowShape = shape
  data.shape = shape === 'rounded-rectangle' ? 'roundedRectangle' : 'diamond'
}

type FlowDocument = { root: { data: Record<string, unknown> } }

export function ensureFlowEdges(doc: FlowDocument): Edge[] {
  const rootMeta = meta(doc) as Record<string, unknown>
  if (!Array.isArray(rootMeta.edges)) {
    const legacy = connections(doc) as Edge[]
    rootMeta.edges = legacy.map(edge => ({
      from: edge.from,
      to: edge.to,
      label: edge.label || '',
      kind: edge.kind || '-->'
    }))
  }
  return rootMeta.edges as Edge[]
}

const kinds = new Set(['-->', '-.->', '<-->'])

function validateEdge(doc: FlowDocument, edge: Edge) {
  const idx = indexMap(doc)
  if (!idx.has(edge.from) || !idx.has(edge.to))
    throw Error('关系必须指向现有节点')
  if (edge.from === edge.to) throw Error('关系不能连接节点自身')
  if (!kinds.has(edge.kind || '-->')) throw Error('关系方向格式无效')
  if (typeof edge.label !== 'string') throw Error('关系条件必须是文本')
}

export type EdgePatch = Partial<Pick<Edge, 'from' | 'to' | 'kind' | 'label'>> &
  Pick<Edge, 'from' | 'to' | 'kind' | 'label'>

export function updateFlowEdge(
  doc: FlowDocument,
  index: number,
  patch: EdgePatch
) {
  const edges = ensureFlowEdges(doc)
  const next: Edge = {
    ...(index >= 0 ? edges[index] : { edgeId: crypto.randomUUID() }),
    from: patch.from,
    to: patch.to,
    kind: patch.kind || '-->',
    label: patch.label || ''
  }
  validateEdge(doc, next)
  if (index < 0) edges.push(next)
  else if (index >= edges.length) throw Error('关系已不存在，请重新打开详情')
  else edges[index] = next
  return next
}

export function removeFlowEdge(doc: FlowDocument, index: number) {
  const edges = ensureFlowEdges(doc)
  if (index < 0 || index >= edges.length)
    throw Error('关系已不存在，请重新打开详情')
  return edges.splice(index, 1)[0]
}

export function nodePath(idx: NodeIndex, uid: string) {
  return idx.get(uid)?.path.join(' / ') || uid
}

export function edgePath(idx: NodeIndex, edge: Edge) {
  return nodePath(idx, edge.from) + ' → ' + nodePath(idx, edge.to)
}

export function isAncestor(idx: NodeIndex, ancestor: string, uid: string) {
  let row = idx.get(uid)
  while (row?.parent) {
    if (row.parent.data.uid === ancestor) return true
    row = idx.get(row.parent.data.uid)
  }
  return false
}

export function edgeIsBack(idx: NodeIndex, edge: Edge) {
  return isAncestor(idx, edge.to, edge.from)
}

export function incoming(edge: Edge, uid: string) {
  return edge.to === uid || (edge.kind === '<-->' && edge.from === uid)
}

export function outgoing(edge: Edge, uid: string) {
  return edge.from === uid || (edge.kind === '<-->' && edge.to === uid)
}
