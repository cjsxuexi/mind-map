import { label } from './model.mjs'
import type { Edge, NodeIndex } from './layout.ts'
import { edgeIsBack, flowShape } from './flow.ts'
import { edgeLabel, placeLabels } from './edge-labels.ts'
import { svg } from './svg.ts'
import type { Box } from './edge-labels.ts'

interface FlowchartOptions {
  canvas: HTMLElement
  idx: NodeIndex
  edges: Edge[]
  root: string
  choose: (uid: string) => void
  edit: (uid: string) => void
  scaleChanged: (scale: number) => void
}

interface FlowPoint {
  uid: string
  node: NodeIndex extends ReadonlyMap<string, infer T>
    ? T extends { node: infer N }
      ? N
      : never
    : never
  shape: ReturnType<typeof flowShape>
  x: number
  y: number
  width: number
  height: number
  lines: string[]
  g?: SVGGElement
}

interface FlowLink {
  edge: Edge
  a: FlowPoint
  b: FlowPoint
  back: boolean
  path: SVGPathElement
  caption?: ReturnType<typeof edgeLabel>
}

function wrap(value: string, size: number) {
  const lines: string[] = []
  for (const source of value.split(/\r?\n/)) {
    const chars = Array.from(source.trim())
    if (!chars.length) {
      lines.push('')
      continue
    }
    for (let i = 0; i < chars.length; i += size)
      lines.push(chars.slice(i, i + size).join(''))
  }
  return lines.length ? lines : ['未命名']
}

function forwardRanks(idx: NodeIndex, edges: readonly Edge[]) {
  const ranks = new Map<string, number>()
  const forward = edges.filter(edge => !edgeIsBack(idx, edge))
  const incoming = new Set(forward.map(edge => edge.to))
  for (const uid of idx.keys()) if (!incoming.has(uid)) ranks.set(uid, 0)
  for (const row of idx.values()) if (!ranks.has(row.uid)) ranks.set(row.uid, 0)
  for (let pass = 0; pass < idx.size; pass++) {
    let changed = false
    for (const edge of forward) {
      const next = Math.max(
        ranks.get(edge.to) || 0,
        (ranks.get(edge.from) || 0) + 1
      )
      if (next !== ranks.get(edge.to)) {
        ranks.set(edge.to, next)
        changed = true
      }
    }
    if (!changed) break
  }
  return ranks
}

function pointsFor(idx: NodeIndex, edges: readonly Edge[], width: number) {
  const ranks = forwardRanks(idx, edges)
  const rows = new Map<number, FlowPoint[]>()
  for (const row of idx.values()) {
    if (['overview', 'group'].includes(row.node.data.role || '')) continue
    const text = label(row.node)
    const shape = flowShape(row.node.data as Record<string, unknown>)
    const lines = wrap(text, shape === 'diamond' ? 8 : 12)
    const base = Math.max(...lines.map(line => Array.from(line).length), 6)
    const contentWidth = Math.min(210, Math.max(120, base * 14 + 28))
    const box =
      shape === 'diamond'
        ? { width: contentWidth + 72, height: Math.max(92, lines.length * 19 + 54) }
        : shape === 'compact-diamond'
        ? { width: contentWidth + 26, height: Math.max(68, lines.length * 18 + 30) }
        : { width: contentWidth + 24, height: Math.max(50, lines.length * 18 + 22) }
    const point: FlowPoint = {
      uid: row.uid,
      node: row.node,
      shape,
      x: 0,
      y: 0,
      width: box.width,
      height: box.height,
      lines
    }
    const rank = ranks.get(row.uid) || 0
    const list = rows.get(rank) || []
    list.push(point)
    rows.set(rank, list)
  }
  const maxRank = Math.max(0, ...rows.keys())
  const height = Math.max(560, ...[...rows.values()].map(list => list.length * 120 + 100))
  for (const [rank, list] of rows) {
    const x = maxRank ? 120 + (rank / maxRank) * (width - 240) : width / 2
    list.forEach((point, i) => {
      point.x = x
      point.y = 70 + ((i + 1) / (list.length + 1)) * (height - 140)
    })
  }
  return { points: new Map([...rows.values()].flat().map(p => [p.uid, p])), height }
}

function route(a: FlowPoint, b: FlowPoint, back: boolean) {
  const ax = a.x,
    ay = a.y + a.height / 2,
    bx = b.x,
    by = b.y - b.height / 2
  if (back) {
    const boundary = Math.max(a.x + a.width / 2, b.x + b.width / 2) + 88
    const start = a.x + a.width / 2,
      end = b.x + b.width / 2
    return `M${start} ${a.y} C${boundary} ${a.y} ${boundary} ${b.y} ${end} ${b.y}`
  }
  if (Math.abs(a.y - b.y) < 12) {
    const start = a.x + (b.x >= a.x ? a.width / 2 : -a.width / 2)
    const end = b.x - (b.x >= a.x ? b.width / 2 : -b.width / 2)
    const mid = (start + end) / 2
    return `M${start} ${a.y} C${mid} ${a.y} ${mid} ${b.y} ${end} ${b.y}`
  }
  const mid = ay + (by - ay) / 2
  return `M${ax} ${ay} C${ax} ${mid} ${bx} ${mid} ${bx} ${by}`
}

function shapePath(point: FlowPoint) {
  const left = point.x - point.width / 2,
    top = point.y - point.height / 2,
    right = point.x + point.width / 2,
    bottom = point.y + point.height / 2
  if (point.shape === 'rounded-rectangle') return ''
  return `${point.x},${top} ${right},${point.y} ${point.x},${bottom} ${left},${point.y}`
}

function nodeBox(point: FlowPoint, parent: SVGGElement) {
  const left = point.x - point.width / 2,
    top = point.y - point.height / 2
  if (point.shape === 'rounded-rectangle')
    svg(parent, 'rect', {
      class: 'flow-shape',
      x: left,
      y: top,
      width: point.width,
      height: point.height,
      rx: 12
    })
  else
    svg(parent, 'polygon', { class: 'flow-shape', points: shapePath(point) })
  const text = svg(parent, 'text', {
    class: 'flow-node-text',
    x: point.x,
    y: point.y,
    'text-anchor': 'middle',
    'dominant-baseline': 'central'
  })
  for (const [i, line] of point.lines.entries())
    svg(
      text,
      'tspan',
      { x: point.x, y: point.y + (i - (point.lines.length - 1) / 2) * 18 },
      line
    )
}

export function flowchart({
  canvas,
  idx,
  edges,
  root,
  choose,
  edit,
  scaleChanged
}: FlowchartOptions) {
  const width = 1100
  const { points, height } = pointsFor(idx, edges, width)
  const frame = svg(canvas, 'svg', {
    class: 'flowchart',
    width: '100%',
    height: '100%',
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': '流程图'
  })
  const defs = svg(frame, 'defs')
  const marker = svg(defs, 'marker', {
    id: 'flow-tip',
    viewBox: '0 0 10 10',
    refX: 9,
    refY: 5,
    markerWidth: 8,
    markerHeight: 8,
    orient: 'auto',
    markerUnits: 'userSpaceOnUse'
  })
  svg(marker, 'path', { d: 'M0 0 L10 5 L0 10 L2 5 Z', fill: '#39748a' })
  const layer = svg(frame, 'g'),
    wires = svg(layer, 'g', { class: 'flow-wires' }),
    captions = svg(layer, 'g', { class: 'flow-captions' }),
    nodeLayer = svg(layer, 'g', { class: 'flow-nodes' })
  const links: FlowLink[] = []
  for (const edge of edges) {
    const a = points.get(edge.from),
      b = points.get(edge.to)
    if (!a || !b) continue
    const back = edgeIsBack(idx, edge)
    const path = svg(wires, 'path', {
      class: 'flow-edge',
      'data-from': edge.from,
      'data-to': edge.to,
      d: route(a, b, back),
      'marker-end': 'url(#flow-tip)'
    })
    if (edge.kind === '-.->') path.setAttribute('stroke-dasharray', '7 5')
    if (edge.kind === '<-->') path.setAttribute('marker-start', 'url(#flow-tip)')
    const caption = edgeLabel(captions, path, edge.label)
    links.push({ edge, a, b, back, path, caption })
  }
  for (const point of points.values()) {
    const g = svg(nodeLayer, 'g', {
      class: 'flow-node',
      'data-uid': point.uid,
      role: 'button',
      tabindex: 0,
      'aria-label': label(point.node)
    })
    point.g = g
    nodeBox(point, g)
    svg(g, 'title', {}, label(point.node))
    g.onclick = () => choose(point.uid)
    g.ondblclick = event => {
      event.stopPropagation()
      edit(point.uid)
    }
    g.onkeydown = event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        choose(point.uid)
      }
    }
  }
  placeLabels(
    links,
    [...points.values()].map(point => ({
      x: point.x,
      y: point.y,
      rx: point.width / 2 + 8,
      ry: point.height / 2 + 8
    })),
    width,
    height
  )
  let scale = 1,
    offsetX = 0,
    offsetY = 0
  function transform() {
    layer.setAttribute(
      'transform',
      `translate(${offsetX} ${offsetY}) scale(${scale})`
    )
    scaleChanged(scale)
  }
  function zoom(f: number, cx = canvas.clientWidth / 2, cy = canvas.clientHeight / 2) {
    const next = Math.min(5, Math.max(0.1, scale * f))
    offsetX = cx - ((cx - offsetX) * next) / scale
    offsetY = cy - ((cy - offsetY) * next) / scale
    scale = next
    transform()
  }
  const view = {
    get scale() {
      return scale
    },
    fit() {
      const cw = Math.max(1, canvas.clientWidth),
        ch = Math.max(1, canvas.clientHeight)
      scale = Math.min(cw / width, ch / height) * 0.94
      offsetX = (cw - width * scale) / 2
      offsetY = (ch - height * scale) / 2
      transform()
    },
    narrow: () => zoom(1 / 1.2),
    enlarge: () => zoom(1.2),
    getTransformData() {
      return { scale, x: offsetX, y: offsetY }
    },
    setTransformData(data: { scale?: number; x?: number; y?: number }) {
      if (Number.isFinite(data.scale)) scale = data.scale as number
      if (Number.isFinite(data.x)) offsetX = data.x as number
      if (Number.isFinite(data.y)) offsetY = data.y as number
      transform()
    }
  }
  function highlight(uid: string, targets: ReadonlySet<string>) {
    const selected = points.get(uid)
    const near = new Set<string>()
    for (const link of links) {
      if (link.edge.from === uid) near.add(link.edge.to)
      if (link.edge.to === uid) near.add(link.edge.from)
    }
    for (const point of points.values()) {
      const active = point.uid === uid
      point.g?.classList.toggle('chosen', active)
      point.g?.classList.toggle('near', near.has(point.uid))
      point.g?.classList.toggle('wiki-target', targets.has(point.uid))
      point.g?.classList.toggle('dim', !!selected && !active && !near.has(point.uid) && !targets.has(point.uid))
    }
    for (const link of links) {
      const active = link.edge.from === uid || link.edge.to === uid
      link.path?.classList.toggle('lit', active)
      link.path?.classList.toggle('dim', !!selected && !active)
      link.caption?.group.classList.toggle('lit', active)
      link.caption?.group.classList.toggle('dim', !!selected && !active)
    }
    return selected
      ? `${near.size} 个相邻节点 · ${links.filter(link => link.edge.from === uid || link.edge.to === uid).length} 条关系`
      : `${points.size} 个节点 · ${links.length} 条关系`
  }
  let pan: { id: number; sx: number; sy: number; x: number; y: number } | null = null
  frame.onpointerdown = event => {
    if (event.button !== 0 || event.target !== frame) return
    pan = { id: event.pointerId, sx: event.clientX, sy: event.clientY, x: offsetX, y: offsetY }
    frame.setPointerCapture(event.pointerId)
  }
  frame.onpointermove = event => {
    if (!pan || pan.id !== event.pointerId) return
    offsetX = pan.x + event.clientX - pan.sx
    offsetY = pan.y + event.clientY - pan.sy
    transform()
  }
  frame.onpointerup = event => {
    if (!pan || pan.id !== event.pointerId) return
    pan = null
  }
  frame.onpointercancel = frame.onlostpointercapture = () => {
    pan = null
  }
  frame.onwheel = event => {
    event.preventDefault()
    const box = frame.getBoundingClientRect()
    zoom(
      event.deltaY < 0 ? 1.12 : 1 / 1.12,
      event.clientX - box.left,
      event.clientY - box.top
    )
  }
  view.fit()
  return {
    view,
    nodes: points,
    highlight,
    resize: () => transform(),
    reveal(uid: string) {
      if (points.has(uid)) view.fit()
    },
    destroy: () => frame.remove(),
    root
  }
}
