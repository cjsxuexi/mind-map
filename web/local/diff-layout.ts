import type { DiffReport, DiffNodeView } from './diff.ts'

export type ArchitectureNode = {
  uid: string
  title: string
  parentUid: string | null
  depth: number
  x: number
  y: number
  changed: boolean
  removed: boolean
}

export type ArchitectureLink = {
  from: ArchitectureNode
  to: ArchitectureNode
}

export type ArchitectureTree = {
  nodes: ArchitectureNode[]
  links: ArchitectureLink[]
  width: number
  height: number
}

const nodeWidth = 176
const nodeHeight = 44
const horizontalGap = 28
const verticalGap = 72

function viewOf(node: DiffReport['nodes'][number]): DiffNodeView {
  return node.after ?? node.before!
}

/** Build a stable, complete hierarchy for the current map and deleted ghosts. */
export function architectureTree(report: DiffReport): ArchitectureTree {
  const items = report.nodes.map(item => {
    const view = viewOf(item)
    return {
      uid: item.uid,
      title: view.title,
      parentUid: view.parentUid,
      depth: 0,
      x: 0,
      y: 0,
      changed: item.changeIds.length > 0,
      removed: !item.after
    } satisfies ArchitectureNode
  })
  const byUid = new Map(items.map(item => [item.uid, item]))
  const children = new Map<string | null, ArchitectureNode[]>()
  for (const item of items) {
    const parent = item.parentUid && byUid.has(item.parentUid) ? item.parentUid : null
    item.parentUid = parent
    const list = children.get(parent) ?? []
    list.push(item)
    children.set(parent, list)
  }

  let leaf = 0
  let maxDepth = 0
  const visited = new Set<string>()
  const visit = (item: ArchitectureNode, depth: number) => {
    if (visited.has(item.uid)) return
    visited.add(item.uid)
    item.depth = depth
    maxDepth = Math.max(maxDepth, depth)
    const nested = children.get(item.uid) ?? []
    if (!nested.length) {
      item.x = 24 + leaf++ * (nodeWidth + horizontalGap)
    } else {
      nested.forEach(child => visit(child, depth + 1))
      item.x = nested.reduce((sum, child) => sum + child.x, 0) / nested.length
    }
    item.y = 24 + depth * (nodeHeight + verticalGap)
  }

  for (const root of children.get(null) ?? []) visit(root, 0)
  for (const item of items) {
    if (!visited.has(item.uid)) visit(item, 0)
  }

  const links = items
    .filter(item => item.parentUid && byUid.has(item.parentUid))
    .map(item => ({ from: byUid.get(item.parentUid!)!, to: item }))
  return {
    nodes: items,
    links,
    width: Math.max(760, 48 + Math.max(1, leaf) * (nodeWidth + horizontalGap)),
    height: Math.max(260, 48 + (maxDepth + 1) * (nodeHeight + verticalGap))
  }
}
