// These are disposable renderer instances, not nodes in the saved SMM.
type RenderNode = {
  left: number
  top: number
  width: number
  height: number
  children: RenderNode[]
  customLeft?: number
  customTop?: number
  group?: { node: { isConnected: boolean } }
  getData: (key: 'customLeft' | 'customTop') => number | undefined
  render: (done?: () => void, force?: boolean) => void
}

type Box = { left: number; top: number; right: number; bottom: number }
const gap = 48

function measure(root: RenderNode) {
  const nodes = [root]
  let left = root.left,
    top = root.top,
    right = left,
    bottom = top
  for (const node of nodes) {
    left = Math.min(left, node.left)
    top = Math.min(top, node.top)
    right = Math.max(right, node.left + node.width)
    bottom = Math.max(bottom, node.top + node.height)
    for (const child of node.children) nodes.push(child)
  }
  return { root, nodes, left, top, width: right - left, height: bottom - top }
}

type Tree = ReturnType<typeof measure>

function place(tree: Tree, left: number, top: number, lazy: boolean) {
  const dx = left - tree.left
  const dy = top - tree.top
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) {
    // In performance mode the library refreshes only the main tree on zoom.
    // Include offscreen children of fixed sheets before fitting the viewport.
    if (lazy && tree.nodes.some(n => !n.group?.node.isConnected))
      tree.root.render(undefined, true)
    return
  }
  // MindMapNode's custom coordinates override its left/top setters. Move
  // the entire visible tree, then redraw its connectors without a new layout.
  for (const node of tree.nodes) {
    if (node.customLeft !== undefined) node.customLeft += dx
    else node.left += dx
    if (node.customTop !== undefined) node.customTop += dy
    else node.top += dy
  }
  tree.root.render(undefined, true)
}

function overlaps(a: Box, b: Box) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

// Run after the library has measured text, images and expanded descendants,
// before fitting the viewport. Do not let unplaced trees claim saved anchors.
export function arrangeForest(roots: RenderNode[], lazy = false) {
  if (roots.length < 2) return
  const reserved: Box[] = []
  const pending: Tree[] = []
  let left = Infinity,
    right = -Infinity,
    bottom = -Infinity,
    area = 0
  for (const root of roots) {
    const tree = measure(root)
    const x = root.getData('customLeft')
    const y = root.getData('customTop')
    const pinned = x !== undefined && y !== undefined
    const anchorLeft = tree.left + (pinned ? x - root.left : 0)
    const anchorTop = tree.top + (pinned ? y - root.top : 0)
    const box = {
      left: anchorLeft,
      top: anchorTop,
      right: anchorLeft + tree.width,
      bottom: anchorTop + tree.height
    }
    area += (tree.width + gap) * (tree.height + gap)
    if (root !== roots[0] && (!pinned || reserved.some(r => overlaps(box, r)))) {
      pending.push(tree)
      continue
    }
    reserved.push(box)
    left = Math.min(left, box.left)
    right = Math.max(right, box.right)
    bottom = Math.max(bottom, box.bottom)
    place(tree, box.left, box.top, lazy && root !== roots[0])
  }

  // Pack in document order below the fixed trees. Aim for a landscape
  // canvas instead of a single long column when there are many sheets.
  const limit = Math.max(right, left + Math.sqrt(area * 1.6))
  let x = left,
    y = bottom + gap
  for (const tree of pending) {
    if (x > left && x + tree.width > limit) {
      x = left
      y = bottom + gap
    }
    place(tree, x, y, lazy)
    bottom = Math.max(bottom, y + tree.height)
    x += tree.width + gap
  }
}
