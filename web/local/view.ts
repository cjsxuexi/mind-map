import { indexMap, connections } from './model.mjs'
import { isFlowShape } from './flow.ts'
import type { Edge, MapNode, NodeIndex } from './layout.ts'

type Root = MapNode & {
  data: {
    mmMeta?: { groups?: number; direction?: string }
    freeNodeTrees?: MapNode[]
  }
}

function isEdge(edge: unknown): edge is Edge {
  return (
    typeof edge === 'object' &&
    edge !== null &&
    'from' in edge &&
    typeof edge.from === 'string' &&
    'to' in edge &&
    typeof edge.to === 'string' &&
    (!('label' in edge) || typeof edge.label === 'string') &&
    (!('kind' in edge) ||
      edge.kind === '-->' ||
      edge.kind === '<-->' ||
      edge.kind === '-.->')
  )
}

// Resolve once on open. A free tree would be lost on a single network canvas.
export function readView(doc: { root: Root }) {
  const { data } = doc.root
  const graph =
    data.role === 'overview' &&
    (data.mmMeta?.groups ?? 0) > 0 &&
    !data.freeNodeTrees?.length
  const idx: NodeIndex = indexMap(doc)
  const edges: Edge[] = connections(doc)
  if (!Array.isArray(edges)) throw Error('连线列表格式错误')
  // Old route maps also use TD. Only explicit flow shapes opt into this view.
  const flow =
    !graph &&
    !data.freeNodeTrees?.length &&
    data.mmMeta?.direction === 'TD' &&
    Array.from(idx.values()).some(({ node }) =>
      'flowShape' in node.data && isFlowShape(node.data.flowShape)
    )
  if (graph) {
    const endpoint = (id: string) => {
      const row = idx.get(id)
      return row && !['overview', 'group'].includes(row.node.data.role ?? '')
    }
    for (const [i, edge] of edges.entries()) {
      if (!isEdge(edge))
        throw Error(`第 ${i + 1} 条连线格式错误，请检查端点、方向和标签`)
      if (!endpoint(edge.from) || !endpoint(edge.to))
        throw Error(
          `第 ${i + 1} 条连线缺少业务节点 · ${edge.from} → ${edge.to}`
        )
    }
  }
  if (flow) {
    const endpoint = (id: string) => {
      const row = idx.get(id)
      return row && !['overview', 'group'].includes(row.node.data.role ?? '')
    }
    for (const [i, edge] of edges.entries()) {
      if (!isEdge(edge) || !endpoint(edge.from) || !endpoint(edge.to))
        throw Error(`第 ${i + 1} 条流程关系无效，请检查端点、方向和条件`)
    }
  }
  return { graph, flow, idx, edges }
}

export function configureView(graph: boolean, flow = false) {
  for (const id of ['level', 'focus', 'isolate', 'editor'])
    document.getElementById(id)!.hidden = graph || flow
  for (const id of ['add', 'duplicate', 'move'])
    document.getElementById(id)!.hidden = graph
  document.getElementById('legend')!.hidden = !graph
  document.getElementById('stage')!.classList.toggle('graph-mode', graph)
  document.getElementById('stage')!.classList.toggle('flow-mode', flow)
  document.querySelector('aside')!.classList.toggle('graph-mode', graph)
  document.querySelector('aside')!.classList.toggle('flow-mode', flow)
}

export function memberHeading(node: MapNode, graph: boolean) {
  if (!graph) return '下级分支'
  return node.data.role === 'overview' ? '节点分组' : '组内节点'
}
