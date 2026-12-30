import { label } from './model.mjs'
import { svg as tag } from './svg.ts'
import type { Edge, NodeIndex } from './layout.ts'

export function drawNetwork({
  uid,
  idx,
  edges,
  navigate
}: {
  uid: string
  idx: NodeIndex
  edges: readonly Edge[]
  navigate: (id: string) => void
}) {
  const modal = document.querySelector<HTMLDialogElement>('#graph')!
  const stack: string[] = []
  const counts = new Map<string, number>()
  const count = (id: string) => counts.get(id) ?? 0
  for (const { from, to } of edges) {
    counts.set(from, count(from) + 1)
    if (to !== from) counts.set(to, count(to) + 1)
  }
  // Preserve the first candidate on ties and ignore disconnected children.
  const hub = (ids: string[]) =>
    ids.reduce((best, id) => (count(id) > count(best) ? id : best), '')
  if (!count(uid)) {
    const children = (idx.get(uid)?.node.children || []).map(n => n.data.uid)
    uid = hub(children) || hub(edges.map(e => e.from))
  }
  const show = (id: string) => {
    const row = idx.get(id)
    if (!row) return
    const name = label(row.node)
    const title = document.createElement('div')
    title.className = 'dialog-head'
    const info = document.createElement('strong')
    info.textContent = name + '  ·  ' + count(id) + ' 条关系'
    const control = (text: string, fn: () => void) => {
      const b = document.createElement('button')
      b.textContent = text
      b.onclick = fn
      title.append(b)
    }
    if (stack.length) control('← 返回', () => show(stack.pop()!))
    title.append(info)
    control('在画布定位', () => {
      modal.close()
      navigate(id)
    })
    control('关闭 ×', () => modal.close())
    const area = document.createElement('div')
    modal.replaceChildren(title, area)
    const groups = [
      edges.filter(e => e.to === id),
      edges.filter(e => e.from === id)
    ]
    const h = Math.max(326, 102 + Math.max(...groups.map(a => a.length)) * 74)
    const svg = tag(area, 'svg', {
      viewBox: '0 0 1070 ' + h,
      width: '100%',
      role: 'img',
      'aria-label': name + ' 的上下游'
    })
    const defs = tag(svg, 'defs', {})
    const arrow = tag(defs, 'marker', {
      id: 'arrow',
      markerWidth: 7,
      markerHeight: 7,
      refX: 6,
      refY: 3.5,
      orient: 'auto-start-reverse'
    })
    tag(arrow, 'path', { d: 'M0 0 L7 3.5 L0 7Z', fill: '#317b92' })
    const text = (
      p: SVGElement,
      x: number,
      y: number,
      value: string,
      size = 14,
      color = '#213e53'
    ) =>
      tag(
        p,
        'text',
        {
          x,
          y,
          fill: color,
          'font-size': size,
          'text-anchor': 'middle',
          'dominant-baseline': 'middle'
        },
        value
      )
    const limits: [SVGTextElement, number][] = []
    const card = (x: number, y: number, target: string, center = false) => {
      const n = idx.get(target)?.node
      const g = tag(svg, 'g', center ? {} : { role: 'button', tabindex: 0 })
      tag(g, 'rect', {
        x: x - 106,
        y: y - 24,
        width: 212,
        height: 48,
        rx: 10,
        fill: center ? '#163753' : '#fff',
        stroke: center
          ? '#163753'
          : n?.data.borderColor?.match(/^#[a-f0-9]{6}$/i)?.[0] || '#85b4be'
      })
      const title = n ? label(n) : target
      const t = text(
        g,
        x,
        y,
        title,
        title.length > 22 ? 13 : 15,
        center ? '#fff' : '#133b4f'
      )
      limits.push([t, 194])
      if (!center && n) {
        const follow = () => {
          stack.push(id)
          show(target)
        }
        g.onclick = follow
        g.onkeydown = e => {
          if (e.key === 'Enter') follow()
        }
      }
    }
    const mid = h / 2 + 10
    for (const [k, lines] of groups.entries()) {
      const x = k ? 942 : 128,
        x1 = k ? 641 : 234,
        x2 = k ? 836 : 429
      text(
        svg,
        x,
        30,
        (k ? '下游' : '上游') + '  /  ' + lines.length,
        14,
        '#45788d'
      )
      lines.forEach((edge, i) => {
        const y = mid + (i - (lines.length - 1) / 2) * 74
        const a = k ? mid : y,
          b = k ? y : mid
        const attr: Record<string, string | number> = {
          d:
            'M' +
            x1 +
            ' ' +
            a +
            ' C ' +
            (x1 + 48) +
            ' ' +
            a +
            ' ' +
            (x2 - 48) +
            ' ' +
            b +
            ' ' +
            x2 +
            ' ' +
            b,
          fill: 'none',
          stroke: '#317b92',
          'stroke-width': 1.6,
          'marker-end': 'url(#arrow)'
        }
        if (edge.kind === '-.->') attr['stroke-dasharray'] = '5 4'
        if (edge.kind === '<-->') attr['marker-start'] = 'url(#arrow)'
        tag(svg, 'path', attr)
        card(x, y, k ? edge.to : edge.from)
      })
      lines.forEach((edge, i) => {
        const y = mid + (i - (lines.length - 1) / 2) * 74
        const msg = typeof edge.label === 'string' ? edge.label : ''
        if (msg) {
          const t = text(
            svg,
            (x1 + x2) / 2,
            (mid + y) / 2,
            msg.replaceAll('\n', ' '),
            12.5,
            '#126d66'
          )
          t.setAttribute('paint-order', 'stroke')
          t.setAttribute('stroke', '#f6fafc')
          t.setAttribute('stroke-width', '6')
          limits.push([t, 174])
        }
      })
    }
    card(535, mid, id, true)
    text(
      svg,
      535,
      h - 20,
      '点击相邻节点继续追踪   ·   双箭头表示双向通信   ·   虚线沿用原图标记',
      13,
      '#536d81'
    )
    // Read all widths before applying any compression.
    const overflow = limits.filter(([t, max]) => t.getComputedTextLength() > max)
    for (const [t, max] of overflow) {
      t.setAttribute('textLength', String(max))
      t.setAttribute('lengthAdjust', 'spacingAndGlyphs')
    }
  }
  modal.showModal()
  show(uid)
}
