// The tree establishes ownership (colour). Only explicit links determine distances.
export function topology(idx, edges) {
  const nodes = new Map(),
    groups = new Map()
  for (const { uid, node, parent } of idx.values()) {
    if (node.data.role === 'group') groups.set(uid, groups.size)
    if (node.data.role === 'overview' || groups.has(uid)) continue
    const group = nodes.get(parent?.data.uid)?.group || parent?.data.uid
    nodes.set(uid, { uid, node, group, neighbors: new Set() })
  }
  const pairs = new Map(),
    links = []
  for (const edge of edges) {
    const a = nodes.get(edge.from),
      b = nodes.get(edge.to)
    if (!a || !b) continue
    if (a !== b) {
      a.neighbors.add(b)
      b.neighbors.add(a)
    }
    const key = JSON.stringify([a.uid, b.uid].sort())
    if (!pairs.has(key)) pairs.set(key, [])
    const link = { a, b, edge }
    pairs.get(key).push(link)
    links.push(link)
  }
  for (const pair of pairs.values()) {
    pair.forEach((l, i) => {
      l.bend = (i - (pair.length - 1) / 2) * (l.a === pair[0].a ? 44 : -44)
    })
  }
  return { nodes, groups, links }
}

function distances(start) {
  const d = new Map([[start, 0]])
  for (const [n, k] of d) {
    for (const m of n.neighbors) if (!d.has(m)) d.set(m, k + 1)
  }
  return d
}

// Minimize stress on graph distances. Stable starting positions keep the same
// map still across selections and edits. Rotate each component to its long axis.
function spread(list, seed) {
  const pairs = []
  list.forEach((p, i) => {
    p.x = Math.cos(i * seed) * Math.sqrt(i)
    p.y = Math.sin(i * seed) * Math.sqrt(i)
    const dist = distances(p)
    for (let j = 0; j < i; j++) pairs.push([p, list[j], dist.get(list[j])])
  })
  for (let pass = 0; pass < 120; pass++) {
    const step = 0.28 * (1 - pass / 120)
    for (const [a, b, d] of pairs) {
      const dx = a.x - b.x,
        dy = a.y - b.y
      const delta =
        (step * (d / Math.max(0.001, Math.hypot(dx, dy)) - 1)) / (d * d)
      a.x += dx * delta
      a.y += dy * delta
      b.x -= dx * delta
      b.y -= dy * delta
    }
  }
  const mean = fn => list.reduce((sum, p) => sum + fn(p), 0) / list.length
  const cx = mean(p => p.x),
    cy = mean(p => p.y)
  for (const p of list) {
    p.x -= cx
    p.y -= cy
  }
  const angle =
    Math.atan2(
      2 * mean(p => p.x * p.y),
      mean(p => p.x * p.x - p.y * p.y)
    ) / 2
  for (const p of list) {
    const { x, y } = p
    p.u = x * Math.cos(angle) + y * Math.sin(angle)
    p.v = y * Math.cos(angle) - x * Math.sin(angle)
  }
}

function score(list) {
  // Prefer layouts with room on both sides of a connection, especially near hubs.
  let cost = 0
  for (const p of list) {
    for (const q of list) {
      if (p === q) continue
      const dx = p.x - q.x,
        dy = p.y - q.y
      const d = Math.hypot(dx, dy)
      cost += Math.max(0, 110 - d) ** 2
      for (const r of q.neighbors) {
        if (r === p || r.uid <= q.uid) continue
        const x = r.x - q.x,
          y = r.y - q.y
        const t = (dx * x + dy * y) / (x * x + y * y || 1)
        if (t <= 0 || t >= 1) continue
        cost += 3 * Math.max(0, 48 - Math.hypot(dx - x * t, dy - y * t)) ** 2
      }
    }
  }
  return cost
}

function place(list, x, y, w, h) {
  if (list.length > 100) {
    // Bound the quadratic solver on large imports.
    const cols = Math.ceil(Math.sqrt((list.length * w) / h))
    const rows = Math.ceil(list.length / cols)
    list.forEach((p, i) => {
      p.x = x + (((i % cols) + 0.5) * w) / cols
      p.y = y + ((Math.floor(i / cols) + 0.5) * h) / rows
    })
    return
  }
  const horiz = w > h
  const mapAxis = (axis, offset, size, pad) => {
    const values = list.map(p => p[axis])
    const min = Math.min(...values),
      max = Math.max(...values)
    return p =>
      offset +
      size / 2 +
      (max - min < 0.1
        ? 0
        : ((p[axis] - min) / (max - min) - 0.5) * (size - 2 * pad))
  }
  let best = Infinity
  const attempts = list.length > 5 && list.length <= 40 ? 16 : 1
  for (let i = 0; i < attempts; i++) {
    spread(list, 2.4 + i * 0.41)
    const left = mapAxis(horiz ? 'u' : 'v', x, w, Math.min(w * 0.36, 88))
    const top = mapAxis(horiz ? 'v' : 'u', y, h, Math.min(h * 0.3, 46))
    for (const p of list) {
      p.x = left(p)
      p.y = top(p) - 7
    }
    const cost = score(list)
    if (cost < best) {
      best = cost
      for (const p of list) {
        p.left = p.x
        p.top = p.y
      }
    }
  }
  for (const p of list) {
    p.x = p.left
    p.y = p.top
  }
}

// Pack disconnected networks without inventing an edge to the root.
export function layout(nodes, width, height) {
  const todo = new Set(nodes.values()),
    parts = []
  while (todo.size) {
    const part = [...distances(todo.values().next().value).keys()]
    part.forEach(n => todo.delete(n))
    parts.push(part)
  }
  parts.sort((a, b) => b.length - a.length)
  function pack(parts, x, y, w, h) {
    if (parts.length === 1) return place(parts[0], x, y, w, h)
    const total = parts.reduce((t, l) => t + l.length, 0)
    let cut = 1,
      n = parts[0].length
    while (n < total / 2) n += parts[cut++].length
    const f = n / total
    if (w > h) {
      pack(parts.slice(0, cut), x, y, w * f, h)
      pack(parts.slice(cut), x + w * f, y, w * (1 - f), h)
    } else {
      pack(parts.slice(0, cut), x, y, w, h * f)
      pack(parts.slice(cut), x, y + h * f, w, h * (1 - f))
    }
  }
  if (parts.length) pack(parts, 0, 0, width, height)
}
