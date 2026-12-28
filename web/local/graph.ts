import { label } from './model.mjs'
import { topology, layout } from './layout.ts'
import type { Edge, Link, NodeIndex, Point } from './layout.ts'
import { svg } from './svg.ts'
import { edgeLabel, placeLabels, overlaps } from './edge-labels.ts'
import type { Box } from './edge-labels.ts'

interface GraphOptions {
  canvas: HTMLElement
  idx: NodeIndex
  edges: Edge[]
  root: string
  positions?: readonly GraphPosition[]
  choose: (uid: string) => void
  edit: (uid: string) => void
  edgeSelected?: (edge: Edge) => void
  scaleChanged: (scale: number) => void
  positionsChanged?: (positions: GraphPosition[]) => void
}

export interface GraphPosition {
  uid: string
  x: number
  y: number
}

interface Dot {
  p: Point
  g: SVGGElement
  text: SVGTextElement
  width: number
}

const colors = [
  '#0c978b',
  '#da8225',
  '#3974d0',
  '#088eae',
  '#8257c9',
  '#419951',
  '#cf537a'
]
function line({ a, b, bend }: Link) {
  if (a === b) return 'M' + a.x + ' ' + (a.y - a.r) + ' c-60 -56 60 -56 4 -3'
  const dx = b.x - a.x,
    dy = b.y - a.y,
    d = Math.hypot(dx, dy) || 1
  const x = (a.x + b.x) / 2 - (dy * bend) / d,
    y = (a.y + b.y) / 2 + (dx * bend) / d
  const tip = (p: Point) => {
    const f = (p.r + 4) / (Math.hypot(x - p.x, y - p.y) || 1)
    return [p.x + (x - p.x) * f, p.y + (y - p.y) * f]
  }
  return 'M' + tip(a) + 'Q' + [x, y] + ' ' + tip(b)
}

// Place names in open space beside each dot. Penalize intersections
// with nodes, previously placed names and the lines leaving the dot.
function names(nodes: Dot[], links: Link[], w: number, h: number) {
  const boxes = nodes.map(({ p }) => ({
    x: p.x,
    y: p.y,
    rx: p.r + 5,
    ry: p.r + 5
  }))
  for (const { p: n, width, text } of [...nodes].sort(
    (a, b) => b.width - a.width
  )) {
    const rx = width / 2 + 7,
      ry = 10
    const candidates = [
      [0, 1],
      [0, -1],
      [1, 0],
      [-1, 0],
      [0.65, 1],
      [-0.65, 1],
      [0.65, -1],
      [-0.65, -1],
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1]
    ]
    let best: Box & { cost: number } = {
      x: n.x,
      y: n.y,
      rx,
      ry,
      cost: Infinity
    }
    candidates.forEach(([dx, dy], i) => {
      const x = n.x + dx * (n.r + rx + 7),
        y = n.y + dy * (n.r + ry + 6)
      let cost = i * 0.2
      if (x - rx < 4 || y - ry < 4 || x + rx > w - 4 || y + ry > h - 4)
        cost += 500
      for (const b of boxes) {
        if (overlaps({ x, y, rx, ry }, b)) cost += 100
      }
      for (const { a, b } of links) {
        for (let j = 1; j < 20; j++) {
          if (
            Math.abs(a.x + ((b.x - a.x) * j) / 20 - x) < rx &&
            Math.abs(a.y + ((b.y - a.y) * j) / 20 - y) < ry
          ) {
            cost += 3
            break
          }
        }
      }
      if (cost < best.cost) best = { x, y, rx, ry, cost }
    })
    boxes.push(best)
    text.setAttribute('x', String(best.x - n.x))
    text.setAttribute('y', String(best.y - n.y))
  }
  return boxes
}

export function graph({
  canvas,
  idx,
  edges,
  root,
  positions = [],
  choose,
  edit,
  edgeSelected,
  scaleChanged,
  positionsChanged
}: GraphOptions) {
  const { nodes, groups, links } = topology(idx, edges)
  const storedPositions = new Map(
    positions
      .filter(
        position =>
          typeof position?.uid === 'string' &&
          Number.isFinite(position.x) &&
          Number.isFinite(position.y)
      )
      .map(position => [position.uid, position])
  )
  const color = (id?: string) =>
    colors[(groups.get(id ?? '') ?? -1) % colors.length] || '#59748e'
  const frame = svg(canvas, 'svg', {
    class: 'topology',
    width: '100%',
    height: '100%',
    'aria-label': '系统关系图'
  })
  const defs = svg(frame, 'defs')
  for (const [id, fill] of [
    ['normal', '#93aaba'],
    ['active', '#077e7a']
  ]) {
    const marker = svg(defs, 'marker', {
      id: 'tip-' + id,
      viewBox: '0 0 10 10',
      refX: 9,
      refY: 5,
      markerWidth: 8,
      markerHeight: 8,
      orient: 'auto-start-reverse',
      markerUnits: 'userSpaceOnUse'
    })
    svg(marker, 'path', { d: 'M0 0 L10 5 L0 10 L2 5 Z', fill })
  }
  const layer = svg(frame, 'g'),
    wires = svg(layer, 'g'),
    captions = svg(layer, 'g')
  const paths = links.map(link => {
    const { a, b, edge } = link
    const hit = svg(wires, 'path', {
      class: 'wire-hit',
      'data-from': a.uid,
      'data-to': b.uid,
      ...(edge.edgeId ? { 'data-edge-id': edge.edgeId } : {}),
      ...(edge.edgeId ? { role: 'button', tabindex: '0' } : {}),
      ...(edge.edgeId
        ? { 'aria-label': '编辑关系 ' + label(a.node) + ' → ' + label(b.node) }
        : {})
    })
    const path = svg(wires, 'path', {
      class: 'wire',
      'data-from': a.uid,
      'data-to': b.uid,
      ...(edge.edgeId ? { 'data-edge-id': edge.edgeId } : {})
    })
    const select = (event: Event) => {
      event.stopPropagation()
      for (const item of paths) {
        item.path.classList.toggle('selected', item.link === link)
        item.hit.classList.toggle('selected', item.link === link)
      }
      path.classList.add('selected')
      hit.classList.add('selected')
      edgeSelected?.(edge)
    }
    if (edge.edgeId) {
      hit.onpointerdown = event => event.stopPropagation()
      hit.onclick = select
      hit.onkeydown = event => {
        if (event instanceof KeyboardEvent && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          select(event)
        }
      }
      path.onclick = select
    }
    if (edge.kind === '-.->') path.setAttribute('stroke-dasharray', '6 5')
    const arrow =
      edge.kind === '<-->' ? ' ↔ ' : edge.kind === '-.->' ? ' ⇢ ' : ' → '
    svg(
      path,
      'title',
      {},
      label(a.node) + arrow + label(b.node) + '  ' + (edge.label || '')
    )
    return { link, path, hit, caption: edgeLabel(captions, path, edge.label) }
  })
  const points = [...nodes.values()].map(p => {
    const title = label(p.node)
    const g = svg(layer, 'g', {
      class: 'point',
      'data-uid': p.uid,
      role: 'button',
      tabindex: 0,
      'aria-label': title
    })
    g.style.setProperty('--dot', color(p.group))
    p.r = 7 + Math.min(11, 1.8 * p.neighbors.size)
    svg(g, 'title', {}, title + ' · ' + p.neighbors.size + ' 个相邻节点')
    svg(g, 'circle', { class: 'halo', r: p.r + 6 })
    svg(g, 'circle', { class: 'dot', r: p.r })
    const text = svg(
      g,
      'text',
      { 'text-anchor': 'middle', 'dominant-baseline': 'central' },
      title.length > 32 ? title.slice(0, 31) + '…' : title
    )
    g.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        choose(p.uid)
      }
    }
    g.ondblclick = () => edit(p.uid)
    return { p, g, text, width: text.getComputedTextLength() }
  })
  let scale = 1,
    x = 0,
    y = 0,
    width = 0,
    height = 0
  function transform() {
    layer.setAttribute(
      'transform',
      'translate(' + x + ' ' + y + ') scale(' + scale + ')'
    )
    scaleChanged(scale)
  }
  function zoom(
    f: number,
    cx = canvas.clientWidth / 2,
    cy = canvas.clientHeight / 2
  ) {
    const next = Math.min(6, Math.max(0.08, scale * f))
    x = cx - ((cx - x) * next) / scale
    y = cy - ((cy - y) * next) / scale
    scale = next
    transform()
  }
  const view = {
    fit() {
      if (repositioned) arrange()
      scale = Math.min(canvas.clientWidth / width, canvas.clientHeight / height)
      x = (canvas.clientWidth - width * scale) / 2
      y = (canvas.clientHeight - height * scale) / 2
      transform()
    },
    narrow: () => zoom(1 / 1.2),
    enlarge: () => zoom(1.2)
  }
  function move(moved?: Point) {
    for (const { p, g } of points)
      if (!moved || p === moved)
        g.setAttribute('transform', 'translate(' + p.x + ' ' + p.y + ')')
    for (const { link, path, hit, caption } of paths) {
      if (moved && link.a !== moved && link.b !== moved) continue
      const d = line(link)
      path.setAttribute('d', d)
      hit.setAttribute('d', d)
      if (moved && caption) {
        const center = path.getPointAtLength(path.getTotalLength() / 2)
        caption.move(center.x, center.y)
      }
    }
  }
  function annotate() {
    const boxes = names(points, links, width, height)
    placeLabels(paths, boxes, width, height)
  }
  let repositioned = false
  function resize() {
    const portrait = canvas.clientHeight > canvas.clientWidth * 1.2
    const w = portrait ? 660 : 1040
    if (w === width) return
    width = w
    height = portrait ? 1040 : 560
    arrange()
  }
  function arrange() {
    repositioned = false
    layout(nodes, width, height)
    for (const point of nodes.values()) {
      const saved = storedPositions.get(point.uid)
      if (!saved) continue
      point.x = saved.x
      point.y = saved.y
    }
    move()
    annotate()
  }
  function highlight(uid: string, targets: ReadonlySet<string>) {
    const selected = nodes.get(uid),
      group = groups.has(uid)
    const matches = (p: Point) => p === selected || (group && p.group === uid)
    for (const { p, g } of points) {
      const chosen = matches(p),
        near = selected?.neighbors.has(p)
      g.classList.toggle('wiki-target', targets.has(p.uid))
      g.setAttribute('aria-pressed', String(chosen))
      g.classList.toggle('chosen', chosen)
      g.classList.toggle('near', !!near)
      g.classList.toggle(
        'dim',
        !!(selected || group) && !chosen && !near && !targets.has(p.uid)
      )
    }
    for (const {
      link: { a, b, edge },
      path,
      caption
    } of paths) {
      const active = matches(a) || matches(b)
      for (const el of [path, caption?.group]) {
        el?.classList.toggle('lit', active)
        el?.classList.toggle('dim', !!(selected || group) && !active)
      }
      const tip = active ? 'url(#tip-active)' : 'url(#tip-normal)'
      path.setAttribute('marker-end', tip)
      if (edge.kind === '<-->') path.setAttribute('marker-start', tip)
      if (active) {
        wires.append(path)
        if (caption) captions.append(caption.group)
      }
    }
    const count = links.filter(l => matches(l.a) || matches(l.b)).length
    return selected
      ? selected.neighbors.size + ' 个相邻节点 · ' + count + ' 条关系'
      : nodes.size + ' 个节点 · ' + links.length + ' 条关系'
  }
  let drag: {
    p?: Point
    sx: number
    sy: number
    x: number
    y: number
    id: number
    moved?: boolean
  } | null = null
  frame.onwheel = e => {
    e.preventDefault()
    const box = frame.getBoundingClientRect()
    zoom(
      e.deltaY < 0 ? 1.12 : 1 / 1.12,
      e.clientX - box.left,
      e.clientY - box.top
    )
  }
  frame.onpointerdown = e => {
    if (e.button !== 0 || drag) return
    if (!(e.target instanceof Element)) return
    if (e.target.closest('.wire, .wire-hit')) return
    const target = e.target.closest<SVGGElement>('.point')
    const p = nodes.get(target?.dataset.uid ?? '')
    drag = {
      p,
      sx: e.clientX,
      sy: e.clientY,
      x: p ? p.x : x,
      y: p ? p.y : y,
      id: e.pointerId
    }
    ;(target || frame).setPointerCapture(e.pointerId)
  }
  frame.onpointermove = e => {
    if (drag?.id !== e.pointerId) return
    const dx = e.clientX - drag.sx,
      dy = e.clientY - drag.sy
    if (!drag.moved && Math.hypot(dx, dy) < 4) return
    drag.moved = true
    if (drag.p) {
      repositioned = true
      drag.p.x = drag.x + dx / scale
      drag.p.y = drag.y + dy / scale
      move(drag.p)
    } else {
      x = drag.x + dx
      y = drag.y + dy
      transform()
    }
  }
  frame.onpointerup = e => {
    if (drag?.id !== e.pointerId) return
    const { p, moved } = drag
    drag = null
    if (!moved) choose(p?.uid || root)
    else if (p) {
      annotate()
      const next = [...nodes.values()].map(point => ({
        uid: point.uid,
        x: point.x,
        y: point.y
      }))
      next.forEach(position => storedPositions.set(position.uid, position))
      positionsChanged?.(next)
    }
  }
  frame.onpointercancel = frame.onlostpointercapture = e => {
    if (drag?.id !== e.pointerId) return
    if (drag.moved && drag.p) annotate()
    drag = null
  }
  resize()
  view.fit()
  return {
    view,
    resize,
    highlight,
    color,
    nodes,
    groups,
    destroy: () => frame.remove(),
    reveal(uid: string) {
      const p = nodes.get(uid)
      if (!p) return
      const cx = x + scale * p.x,
        cy = y + scale * p.y
      if (
        cx < 40 ||
        cy < 40 ||
        cx > canvas.clientWidth - 40 ||
        cy > canvas.clientHeight - 40
      )
        view.fit()
    }
  }
}
