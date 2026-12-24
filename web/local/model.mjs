// The full SMM is authoritative. Render a safe, disposable copy, never a subtree as a file.
export const fresh = () => crypto.randomUUID()
export const roots = doc => [doc.root, ...(doc.root.data.freeNodeTrees || [])]
export const meta = doc => doc.root.data.mmMeta
export const label = node =>
  String(node.data.text ?? '')
    .replace(/<[^>]*>/g, '')
    .trim() || '未命名'
export const clone = val => structuredClone(val)
const list = x => (Array.isArray(x) ? x : x ? [x] : [])
export function rows(doc) {
  const result = []
  function visit(node, parent, path) {
    if (
      !node?.data ||
      typeof node.data !== 'object' ||
      Array.isArray(node.data) ||
      !Array.isArray(node.children ?? [])
    )
      throw Error('节点结构有误 · ' + path.join(' / '))
    path = path.concat(label(node))
    result.push({ node, parent, path, uid: node.data.uid })
    for (const child of node.children || []) visit(child, node, path)
  }
  for (const root of roots(doc)) visit(root, null, [])
  return result
}
export const indexMap = doc => new Map(rows(doc).map(row => [row.uid, row]))
export function prepare(input, newMap = false) {
  const bare = !input?.root
  const doc = clone(bare ? { root: input } : input)
  if (!doc.root?.data) throw Error('请打开 .smm 的完整文件或节点树')
  doc.layout ||= 'logicalStructure'
  doc.theme ||= { template: 'default', config: {} }
  doc.view ??= {
    transform: { scaleX: 1, scaleY: 1, translateX: 0, translateY: 0 },
    state: { scale: 1, x: 0, y: 0, sx: 0, sy: 0 }
  }
  const seen = new Map()
  let missing = 0
  function check(data, path) {
    if (!data.uid) {
      data.uid = fresh()
      missing++
    }
    if (typeof data.uid !== 'string') throw Error('UID 需要是文字 · ' + path)
    if (seen.has(data.uid))
      throw Error(
        '重复 UID ' + data.uid + ' · ' + seen.get(data.uid) + ' 和 ' + path
      )
    seen.set(data.uid, path)
  }
  for (const { node, path } of rows(doc)) {
    check(node.data, path.join(' / '))
    for (const g of list(node.data.generalization))
      check(g, path.concat(g.text || '概要').join(' / '))
  }
  const old = meta(doc) || {}
  if (old.formatVersion && old.formatVersion !== 1)
    throw Error('未支持的扩展版本，未修改原文件')
  doc.root.data.mmMeta = {
    ...old,
    formatVersion: 1,
    mapId: newMap ? fresh() : old.mapId || fresh()
  }
  return {
    doc,
    missing,
    bare,
    upgrade: !!(missing || bare || !old.mapId || !old.formatVersion)
  }
}
export const pack = (doc, bare = false) => (bare ? doc.root : doc)
function rewrite(data, ids) {
  const ref = id => ids.get(id) ?? id
  data.uid = ref(data.uid)
  if (data.nodeLink) data.nodeLink = ref(data.nodeLink)
  if (data.incoming?.from) data.incoming.from = ref(data.incoming.from)
  if (data.associativeLineTargets)
    data.associativeLineTargets = data.associativeLineTargets.map(ref)
  for (const key of ['associativeLineText', 'associativeLineStyle']) {
    if (data[key])
      data[key] = Object.fromEntries(
        Object.entries(data[key]).map(([id, x]) => [ref(id), x])
      )
  }
}
export function duplicate(doc, id) {
  const { node, parent } = indexMap(doc).get(id)
  if (!parent) throw Error('请用「复制为新图」复制整图')
  const copy = clone(node)
  const data = rows({ root: copy }).flatMap(r => [
    r.node.data,
    ...list(r.node.data.generalization)
  ])
  const ids = new Map(data.map(d => [d.uid, fresh()]))
  data.forEach(d => rewrite(d, ids))
  const edges = meta(doc).edges
  if (edges)
    edges.push(
      ...edges
        .filter(e => ids.has(e.from))
        .map(e => ({ ...e, from: ids.get(e.from), to: ids.get(e.to) || e.to }))
    )
  parent.children.splice(parent.children.indexOf(node) + 1, 0, copy)
  syncParent(doc, copy, parent)
  return copy.data.uid
}
// In the decision-tree conversion only, parentage also defines the route.
export function syncParent(doc, node, parent, previousParent) {
  const m = meta(doc)
  if (m.direction !== 'TD' || m.groups !== 0 || !Array.isArray(m.edges)) return
  const to = node.data.uid,
    from = parent.data.uid
  const tag = node.data.incoming?.label || ''
  node.data.incoming = { from, label: tag }
  const edge = m.edges.find(
    e => e.to === to && (!previousParent || e.from === previousParent.data.uid)
  )
  if (edge) edge.from = from
  else m.edges.push({ from, to, label: tag, kind: '-->' })
}
export function moveNode(doc, id, dest) {
  const idx = indexMap(doc),
    { node, parent } = idx.get(id)
  if (!parent || !idx.has(dest) || indexMap({ root: node }).has(dest))
    throw Error('不能移动根节点或移入自身分支')
  parent.children.splice(parent.children.indexOf(node), 1)
  const next = idx.get(dest).node
  ;(next.children ??= []).push(node)
  syncParent(doc, node, next, parent)
}
export function imageUrl(doc, d) {
  const src = doc.root.data.imgMap?.[d.image] || d.image
  return typeof src === 'string' &&
    /^data:image\/(png|jpeg|gif|webp);base64,/i.test(src)
    ? src
    : ''
}
export function setImage(doc, id, url, size) {
  const img = (doc.root.data.imgMap ??= {})
  const d = indexMap(doc).get(id).node.data
  const before = d.image
  if (!url) {
    delete d.image
    delete d.imageSize
    delete d.imageTitle
  } else {
    const key =
      Object.keys(img).find(k => img[k] === url) || 'smm_img_key_' + fresh()
    img[key] = url
    d.image = key
    d.imageSize = size
  }
  if (before && !rows(doc).some(r => r.node.data.image === before))
    delete img[before]
}
export function connections(doc) {
  if (meta(doc).edges) return meta(doc).edges
  return rows(doc).flatMap(({ node, uid }) =>
    (node.data.associativeLineTargets || []).map(to => ({
      from: uid,
      to,
      label: node.data.associativeLineText?.[to] || ''
    }))
  )
}
export function project(doc, focus, collapsed) {
  const source = focus ? indexMap(doc).get(focus).node : doc.root
  const shape = data => {
    if (data.flowShape === 'diamond') return 'diamond'
    if (data.flowShape === 'compact-diamond') return 'compactDiamond'
    if (data.flowShape === 'rounded-rectangle') return 'roundedRectangle'
    if (data.shape === 'diamond' || data.shape === 'roundedRectangle')
      return data.shape
    return data.role === 'decision' ? 'compactDiamond' : undefined
  }
  function show(node) {
    const d = node.data
    const data = {
      uid: d.uid,
      text: label(node),
      expand: !collapsed.has(d.uid)
    }
    if (d.incoming?.label && data.text.length > 8)
      data.text = data.text.replace(' · ', '\n')
    for (const key of ['fillColor', 'borderColor', 'lineColor', 'color']) {
      if (/^#[a-f0-9]{3,8}$/i.test(d[key])) data[key] = d[key]
    }
    if (d.dir === 'left' || d.dir === 'right') data.dir = d.dir
    if (d.fontWeight === 'bold') data.fontWeight = d.fontWeight
    const nodeShape = shape(d)
    if (nodeShape) data.shape = nodeShape
    const url = imageUrl(doc, d)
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
  const root = show(source)
  if (!focus && doc.root.data.freeNodeTrees)
    root.data.freeNodeTrees = doc.root.data.freeNodeTrees.map(show)
  return root
}
export class FileSession {
  constructor(handle, base) {
    this.handle = handle
    this.base = base
    this.queue = Promise.resolve()
  }
  save(text) {
    const write = async () => {
      if ((await (await this.handle.getFile()).text()) !== this.base)
        throw Error('检测到外部修改，已停止写入。请另存副本。')
      const w = await this.handle.createWritable()
      try {
        await w.write(text)
        await w.close()
      } catch (error) {
        try {
          await w.abort()
        } catch {}
        throw error
      }
      this.base = text
    }
    this.queue = this.queue.then(write, write)
    return this.queue
  }
}
