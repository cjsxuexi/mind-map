import { label } from './model.mjs'
import { topology, layout } from './layout.mjs'

const colors = [
  '#0c978b',
  '#da8225',
  '#3974d0',
  '#088eae',
  '#8257c9',
  '#419951',
  '#cf537a'
]
function svg(parent, tag, attrs = {}, text) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  if (text != null) el.textContent = text
  parent.append(el)
  return el
}
function line({ a, b, bend }) {
  if (a === b) return 'M' + a.x + ' ' + (a.y - a.r) + ' c-60 -56 60 -56 4 -3'
  const dx = b.x - a.x,
    dy = b.y - a.y,
    d = Math.hypot(dx, dy) || 1
  const x = (a.x + b.x) / 2 - (dy * bend) / d,
    y = (a.y + b.y) / 2 + (dx * bend) / d
  const tip = p => {
    const f = (p.r + 4) / (Math.hypot(x - p.x, y - p.y) || 1)
    return [p.x + (x - p.x) * f, p.y + (y - p.y) * f]
  }
  return 'M' + tip(a) + 'Q' + [x, y] + ' ' + tip(b)
}

// Place names in open space beside each dot. Penalize intersections
// with nodes, previously placed names and the lines leaving the dot.
function names(nodes, links, w, h) {
  const boxes = nodes.map(p => ({ x: p.x, y: p.y, rx: p.r + 5, ry: p.r + 5 }))
  for (const n of [...nodes].sort((a, b) => b.width - a.width)) {
    const rx = n.width / 2 + 6,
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
    let best
    candidates.forEach(([dx, dy], i) => {
      const x = n.x + dx * (n.r + rx + 7),
        y = n.y + dy * (n.r + ry + 6)
      let cost = i * 0.2
      if (x - rx < 4 || y - ry < 4 || x + rx > w - 4 || y + ry > h - 4)
        cost += 500
      for (const b of boxes) {
        if (Math.abs(x - b.x) < rx + b.rx && Math.abs(y - b.y) < ry + b.ry)
          cost += 100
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
      if (!best || cost < best.cost) best = { x, y, rx, ry, cost }
    })
    boxes.push(best)
    n.text.setAttribute('x', best.x - n.x)
    n.text.setAttribute('y', best.y - n.y)
  }
}

export function graph({
  canvas,
  idx,
  edges,
  root,
  choose,
  edit,
  scaleChanged
}) {
  const { nodes, groups, links } = topology(idx, edges)
  const points = [...nodes.values()]
  const color = id => colors[groups.get(id) % colors.length] || '#59748e'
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
    wires = svg(layer, 'g')
  for (const link of links) {
    const { a, b, edge } = link
    const path = (link.path = svg(wires, 'path', {
      class: 'wire',
      'data-from': a.uid,
      'data-to': b.uid
    }))
    if (edge.kind === '-.->') path.setAttribute('stroke-dasharray', '6 5')
    const arrow =
      edge.kind === '<-->' ? ' ↔ ' : edge.kind === '-.->' ? ' ⇢ ' : ' → '
    svg(
      path,
      'title',
      {},
      label(a.node) + arrow + label(b.node) + '  ' + (edge.label || '')
    )
  }
  for (const p of points) {
    const title = label(p.node)
    const g = (p.g = svg(layer, 'g', {
      class: 'point',
      'data-uid': p.uid,
      role: 'button',
      tabindex: 0,
      'aria-label': title
    }))
    g.style.setProperty('--dot', color(p.group))
    p.r = 7 + Math.min(11, 1.8 * p.neighbors.size)
    svg(g, 'title', {}, title + ' · ' + p.neighbors.size + ' 个相邻节点')
    svg(g, 'circle', { class: 'halo', r: p.r + 6 })
    svg(g, 'circle', { class: 'dot', r: p.r })
    p.text = svg(
      g,
      'text',
      { 'text-anchor': 'middle', 'dominant-baseline': 'central' },
      title.length > 32 ? title.slice(0, 31) + '…' : title
    )
    p.width = p.text.getComputedTextLength()
    g.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        choose(p.uid)
      }
    }
    g.ondblclick = () => edit(p.uid)
  }
  let scale, x, y, width, height
  function transform() {
    layer.setAttribute(
      'transform',
      'translate(' + x + ' ' + y + ') scale(' + scale + ')'
    )
    scaleChanged(scale)
  }
  function zoom(f, cx = canvas.clientWidth / 2, cy = canvas.clientHeight / 2) {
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
  function move() {
    for (const p of points)
      p.g.setAttribute('transform', 'translate(' + p.x + ' ' + p.y + ')')
    for (const l of links) l.path.setAttribute('d', line(l))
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
    names(points, links, width, height)
    move()
  }
  function highlight(uid) {
    const selected = nodes.get(uid),
      group = groups.has(uid)
    const matches = p => p === selected || (group && p.group === uid)
    for (const p of points) {
      const chosen = matches(p),
        near = selected?.neighbors.has(p)
      p.g.setAttribute('aria-pressed', String(chosen))
      p.g.classList.toggle('chosen', chosen)
      p.g.classList.toggle('near', !!near)
      p.g.classList.toggle('dim', !!(selected || group) && !chosen && !near)
    }
    for (const { a, b, edge, path } of links) {
      const active = matches(a) || matches(b)
      path.classList.toggle('lit', active)
      path.classList.toggle('dim', !!(selected || group) && !active)
      const tip = active ? 'url(#tip-active)' : 'url(#tip-normal)'
      path.setAttribute('marker-end', tip)
      if (edge.kind === '<-->') path.setAttribute('marker-start', tip)
      if (active) wires.append(path)
    }
    const count = links.filter(l => matches(l.a) || matches(l.b)).length
    return selected
      ? selected.neighbors.size + ' 个相邻节点 · ' + count + ' 条关系'
      : nodes.size + ' 个节点 · ' + links.length + ' 条关系'
  }
  let drag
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
    const p = nodes.get(e.target.closest('.point')?.dataset.uid)
    drag = {
      p,
      sx: e.clientX,
      sy: e.clientY,
      x: p ? p.x : x,
      y: p ? p.y : y,
      id: e.pointerId
    }
    ;(p?.g || frame).setPointerCapture(e.pointerId)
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
      move()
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
    else if (p) names(points, links, width, height)
  }
  frame.onpointercancel = frame.onlostpointercapture = e => {
    if (drag?.id === e.pointerId) drag = null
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
    reveal(uid) {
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
