type Color = 'fillColor' | 'borderColor' | 'lineColor' | 'color'
type Source = {
  data: {
    uid: string
    incoming?: { label?: unknown }
    imageSize?: { width?: unknown; height?: unknown }
    dir?: unknown
    fontWeight?: unknown
    customLeft?: unknown
    customTop?: unknown
  } & Partial<Record<Color, unknown>>
  children?: Source[]
}
type Display = {
  data: {
    uid: string
    text: string
    expand: boolean
    dir?: 'left' | 'right'
    fontWeight?: 'bold'
    image?: string
    imageSize?: { width: number; height: number }
    customLeft?: number
    customTop?: number
    freeNodeTrees?: Display[]
  } & Partial<Record<Color, string>>
  children: Display[]
}

function coordinate(value: unknown): value is number {
  return typeof value === 'number' && Math.abs(value) <= Number.MAX_SAFE_INTEGER
}

// Only project display fields. Custom positions belong to canvas roots, never
// to a focused subtree or to a child placed by the automatic branch layout.
export function projectTree(
  source: Source,
  free: Source[] | undefined,
  collapsed: ReadonlySet<string>,
  label: (node: Source) => string,
  imageUrl: (data: Source['data']) => string
): Display {
  function show(node: Source): Display {
    const d = node.data
    const data: Display['data'] = {
      uid: d.uid,
      text: label(node),
      expand: !collapsed.has(d.uid)
    }
    if (d.incoming?.label && data.text.length > 8)
      data.text = data.text.replace(' · ', '\n')
    for (const key of ['fillColor', 'borderColor', 'lineColor', 'color'] as const) {
      const color = d[key]
      if (typeof color === 'string' && /^#[a-f0-9]{3,8}$/i.test(color))
        data[key] = color
    }
    if (d.dir === 'left' || d.dir === 'right') data.dir = d.dir
    if (d.fontWeight === 'bold') data.fontWeight = d.fontWeight
    const url = imageUrl(d)
    if (url) {
      data.image = url
      const { width, height } = d.imageSize || {}
      data.imageSize = {
        width: Number(width) || 120,
        height: Number(height) || 80
      }
    }
    return { data, children: (node.children || []).map(show) }
  }

  function canvas(node: Source) {
    const tree = show(node)
    const { customLeft, customTop } = node.data
    if (free?.length && coordinate(customLeft) && coordinate(customTop)) {
      tree.data.customLeft = customLeft
      tree.data.customTop = customTop
    }
    return tree
  }

  const root = canvas(source)
  if (free) root.data.freeNodeTrees = free.map(canvas)
  return root
}
