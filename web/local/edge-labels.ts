import { svg } from './svg.ts'

export interface Box {
  x: number
  y: number
  rx: number
  ry: number
}

export function overlaps(a: Box, b: Box) {
  return Math.abs(a.x - b.x) < a.rx + b.rx && Math.abs(a.y - b.y) < a.ry + b.ry
}

export function edgeLabel(
  parent: SVGGElement,
  path: SVGPathElement,
  value?: string
) {
  if (typeof value !== 'string' || !value.trim()) return
  const lines = value
    .trim()
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean)
  const group = svg(parent, 'g', {
    class: 'edge-label',
    'data-from': path.dataset.from!,
    'data-to': path.dataset.to!,
    'aria-hidden': 'true'
  })
  const text = svg(group, 'text', {
    'text-anchor': 'middle',
    'dominant-baseline': 'central'
  })
  const spans = lines.map((line, i) =>
    svg(
      text,
      'tspan',
      { x: 0, y: (i - (lines.length - 1) / 2) * 14 },
      line
    )
  )
  let rx: number | undefined
  function move(x: number, y: number) {
    group.setAttribute('transform', `translate(${x} ${y})`)
  }
  return {
    group,
    // placeLabels reads these after all captions and nodes are in the SVG.
    get rx() {
      if (rx === undefined) {
        let width = 0
        for (const span of spans)
          width = Math.max(width, span.getComputedTextLength())
        rx = width / 2 + 5
      }
      return rx
    },
    ry: lines.length * 7 + 2,
    move
  }
}

type Wire = { path: SVGPathElement; caption?: ReturnType<typeof edgeLabel> }

// Sample the actual clipped path so curves, parallel links and loops all use
// the same coordinates as their arrows. Only refit after layout or drag end.
export function placeLabels(
  wires: Wire[],
  boxes: Box[],
  width: number,
  height: number
) {
  if (!wires.some(wire => wire.caption)) return
  const routes = wires.map(({ path, caption }) => {
    const length = path.getTotalLength()
    const samples = Array.from({ length: 21 }, (_, i) => {
      const { x, y } = path.getPointAtLength((length * i) / 20)
      return { x, y }
    })
    const xs = samples.map(p => p.x),
      ys = samples.map(p => p.y)
    const left = Math.min(...xs),
      right = Math.max(...xs)
    const top = Math.min(...ys),
      bottom = Math.max(...ys)
    const bounds = {
      x: (left + right) / 2,
      y: (top + bottom) / 2,
      rx: (right - left) / 2,
      ry: (bottom - top) / 2
    }
    return { caption, samples, bounds }
  })
  // Larger, multiline labels have fewer viable positions.
  const area = ({ caption }: (typeof routes)[number]) =>
    caption ? caption.rx * caption.ry : 0
  routes.sort((a, b) => area(b) - area(a))
  for (const { caption, samples, bounds } of routes) {
    if (!caption) continue
    const { rx, ry } = caption
    // Reject distant obstacles once per label, not once per candidate.
    const reach = {
      ...bounds,
      rx: bounds.rx + rx + 28,
      ry: bounds.ry + ry + 28
    }
    const nearby = routes.filter(route => overlaps(reach, route.bounds))
    const obstacles = boxes.filter(box => overlaps(reach, box))
    let best = { x: 0, y: 0, score: Infinity }
    for (let i = 5; i <= 15; i++) {
      const point = samples[i]
      const dx = samples[i + 1].x - samples[i - 1].x
      const dy = samples[i + 1].y - samples[i - 1].y
      const length = Math.hypot(dx, dy) || 1
      for (const offset of [0, 12, -12, 20, -20, 28, -28]) {
        const x = point.x - (dy / length) * offset
        const y = point.y + (dx / length) * offset
        const box = { x, y, rx, ry }
        let score = Math.abs(i - 10) + Math.abs(offset) * 0.45
        if (
          x - rx < 1 ||
          x + rx > width - 1 ||
          y - ry < 1 ||
          y + ry > height - 1
        )
          score += 5000
        for (const other of obstacles) {
          if (overlaps(box, other)) score += 1000
          if (score >= best.score) break
        }
        if (score >= best.score) continue
        for (const route of nearby) {
          if (score >= best.score) break
          if (!overlaps(box, route.bounds)) continue
          const own = route.samples === samples
          for (let j = 0; j < route.samples.length; j++) {
            const p = route.samples[j]
            if (Math.abs(p.x - x) < rx && Math.abs(p.y - y) < ry)
              score += j === 0 || j === 20 ? 80 : own ? 1 : 8
          }
        }
        if (score < best.score) best = { x, y, score }
      }
    }
    caption.move(best.x, best.y)
    boxes.push({ x: best.x, y: best.y, rx, ry })
  }
}
