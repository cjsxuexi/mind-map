export type DiffKind =
  | 'added'
  | 'removed'
  | 'title'
  | 'move'
  | 'order'
  | 'note'
  | 'chapter'
  | 'image'
  | 'shape'
  | 'edge-added'
  | 'edge-removed'
  | 'edge-label'
  | 'reroute'

export type DiffInputCode =
  | 'BASELINE_MISSING'
  | 'INVALID_MAP'
  | 'MAP_ID_MISSING'
  | 'MAP_ID_MISMATCH'
  | 'DUPLICATE_UID'
  | 'UID_MISSING'

export class DiffInputError extends Error {
  code: DiffInputCode

  constructor(code: DiffInputCode, message: string) {
    super(message)
    this.name = 'DiffInputError'
    this.code = code
  }
}

export type DiffNodeView = {
  uid: string
  title: string
  path: string[]
  parentUid: string | null
}

export type DiffChange = {
  id: string
  kind: DiffKind
  uid?: string
  from?: string
  to?: string
  message: string
  before?: string
  after?: string
  beforePath?: string[]
  afterPath?: string[]
}

export type DiffNode = {
  uid: string
  before?: DiffNodeView
  after?: DiffNodeView
  changeIds: string[]
}

export type DiffSummary = Record<DiffKind, number> & {
  total: number
  business: number
}

export type DiffReport = {
  mapId: string
  baseline: { label?: string; nodeCount: number }
  current: { label?: string; nodeCount: number }
  nodes: DiffNode[]
  changes: DiffChange[]
  summary: DiffSummary
  zeroBusinessChange: boolean
}

type ValueRecord = Record<string, unknown>

type NodeState = DiffNodeView & {
  note: string
  chapter: string
  image: string
  shape: string
  index: number
}

type EdgeState = {
  from: string
  to: string
  label: string
  kind: string
}

type MapState = {
  mapId: string
  nodes: Map<string, NodeState>
  data: Map<string, ValueRecord>
  order: string[]
  edges: EdgeState[]
  reroutes: RerouteState[]
}

type RerouteState = {
  from: string
  oldTo: string
  newTo: string
  label: string
}

const isRecord = (value: unknown): value is ValueRecord =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

function plainText(value: unknown) {
  return typeof value === 'string'
    ? value.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
    : ''
}

function canonical(value: unknown): string {
  if (value === undefined) return ''
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  const record = value as ValueRecord
  return (
    '{' +
    Object.keys(record)
      .sort()
      .map(key => JSON.stringify(key) + ':' + canonical(record[key]))
      .join(',') +
    '}'
  )
}

function display(value: string) {
  if (!value) return '（空）'
  return value.length > 220 ? value.slice(0, 217) + '...' : value
}

function hash(value: string) {
  let first = 2166136261
  let second = 16777619
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    first ^= code
    first = Math.imul(first, 16777619)
    second ^= code + index
    second = Math.imul(second, 2166136261)
  }
  return (first >>> 0).toString(16).padStart(8, '0') + (second >>> 0).toString(16).padStart(8, '0')
}

function imageSignature(rootData: ValueRecord, data: ValueRecord) {
  const key = data.image
  if (typeof key !== 'string' || !key) return ''
  const imgMap = isRecord(rootData.imgMap) ? rootData.imgMap : {}
  const source = typeof imgMap[key] === 'string' ? imgMap[key] : key
  const size = isRecord(data.imageSize)
    ? [data.imageSize.width, data.imageSize.height]
    : []
  return canonical({ digest: hash(source), size })
}

function shapeSignature(data: ValueRecord) {
  const fields = [
    'shape',
    'nodeShape',
    'type',
    'borderRadius',
    'borderWidth',
    'borderColor',
    'fillColor',
    'color',
    'fontWeight',
    'fontSize'
  ]
  const style = isRecord(data.style) ? data.style : {}
  const shape: ValueRecord = {}
  for (const key of fields) {
    if (data[key] !== undefined) shape[key] = data[key]
    else if (style[key] !== undefined) shape[key] = style[key]
  }
  return canonical(shape)
}

function chapterSignature(data: ValueRecord) {
  const refs = list(data.wikiRefs).filter(isRecord).map(ref => ({
    repo: ref.repo,
    path: ref.path,
    heading: ref.heading,
    ...(ref.version === undefined ? {} : { version: ref.version })
  }))
  return canonical(refs)
}

function noteSignature(data: ValueRecord) {
  return canonical(data.note ?? data.notes ?? '')
}

function mapIdOf(root: ValueRecord) {
  const data = root.data
  const meta = isRecord(data) && isRecord(data.mmMeta) ? data.mmMeta : undefined
  return meta?.mapId
}

function ensureObject(value: unknown, message: string): ValueRecord {
  if (!isRecord(value)) throw new DiffInputError('INVALID_MAP', message)
  return value
}

function edgesOf(rootData: ValueRecord): EdgeState[] {
  const meta = isRecord(rootData.mmMeta) ? rootData.mmMeta : {}
  if (Array.isArray(meta.edges)) {
    return meta.edges.filter(isRecord).filter(edge =>
      typeof edge.from === 'string' && typeof edge.to === 'string'
    ).map(edge => ({
      from: edge.from as string,
      to: edge.to as string,
      label: typeof edge.label === 'string' ? edge.label : '',
      kind: typeof edge.kind === 'string' ? edge.kind : '-->'
    }))
  }
  return []
}

function deriveEdges(dataByUid: Map<string, ValueRecord>) {
  const result: EdgeState[] = []
  for (const [uid, source] of dataByUid) {
    for (const target of list(source?.associativeLineTargets)) {
      if (typeof target !== 'string') continue
      const labels = isRecord(source?.associativeLineText)
        ? source.associativeLineText[target]
        : ''
      result.push({
        from: uid,
        to: target,
        label: typeof labels === 'string' ? labels : '',
        kind: '-.->'
      })
    }
  }
  return result
}

function reroutesOf(rootData: ValueRecord): RerouteState[] {
  const meta = isRecord(rootData.mmMeta) ? rootData.mmMeta : {}
  const raw = meta.reroutes ?? meta.routeChanges ?? meta.edgeChanges
  return list(raw).filter(isRecord).flatMap(item => {
    const from = item.from ?? item.uid
    const oldTo = item.oldTo ?? (isRecord(item.old) ? item.old.to : undefined)
    const newTo = item.newTo ?? (isRecord(item.new) ? item.new.to : undefined)
    if (typeof from !== 'string' || typeof oldTo !== 'string' || typeof newTo !== 'string') return []
    return [{
      from,
      oldTo,
      newTo,
      label: typeof item.label === 'string' ? item.label : ''
    }]
  })
}

function readMap(input: unknown): MapState {
  const document = ensureObject(input, '比较输入必须是完整的 .smm JSON')
  const root = ensureObject(document.root, '比较输入缺少 root 根节点')
  const rootData = ensureObject(root.data, '比较输入缺少 root.data')
  const rawMapId = mapIdOf(root)
  if (typeof rawMapId !== 'string' || !rawMapId.trim())
    throw new DiffInputError('MAP_ID_MISSING', '导图缺少稳定图 ID，拒绝猜测配对')

  const nodes = new Map<string, NodeState>()
  const dataByUid = new Map<string, ValueRecord>()
  const order: string[] = []
  const visit = (raw: unknown, parentUid: string | null, path: string[], index: number) => {
    const node = ensureObject(raw, '节点结构无效')
    const data = ensureObject(node.data, '节点缺少 data 对象')
    if (typeof data.uid !== 'string' || !data.uid.trim())
      throw new DiffInputError('UID_MISSING', '节点缺少稳定 UID，拒绝猜测配对')
    const uid = data.uid
    if (nodes.has(uid)) throw new DiffInputError('DUPLICATE_UID', '重复 UID ' + uid + '，拒绝比较')
    const title = plainText(data.text) || '未命名'
    const nextPath = [...path, title]
    nodes.set(uid, {
      uid,
      title,
      path: nextPath,
      parentUid,
      note: noteSignature(data),
      chapter: chapterSignature(data),
      image: imageSignature(rootData, data),
      shape: shapeSignature(data),
      index
    })
    dataByUid.set(uid, data)
    order.push(uid)
    if (node.children !== undefined && !Array.isArray(node.children))
      throw new DiffInputError('INVALID_MAP', '节点 children 必须是数组')
    list(node.children).forEach((child, childIndex) => visit(child, uid, nextPath, childIndex))
  }
  visit(root, null, [], 0)
  list(rootData.freeNodeTrees).forEach((tree, index) => visit(tree, null, ['（游离画布）'], index))
  const meta = isRecord(rootData.mmMeta) ? rootData.mmMeta : {}
  const explicitEdges = Array.isArray(meta.edges)
  const edges = explicitEdges ? edgesOf(rootData) : deriveEdges(dataByUid)
  return { mapId: rawMapId, nodes, data: dataByUid, order, edges, reroutes: reroutesOf(rootData) }
}

const edgeKey = (edge: EdgeState) => [edge.from, edge.to, edge.kind, edge.label].join('\u0000')
const pairKey = (edge: EdgeState) => [edge.from, edge.to, edge.kind].join('\u0000')

function emptySummary(): DiffSummary {
  return {
    added: 0,
    removed: 0,
    title: 0,
    move: 0,
    order: 0,
    note: 0,
    chapter: 0,
    image: 0,
    shape: 0,
    'edge-added': 0,
    'edge-removed': 0,
    'edge-label': 0,
    reroute: 0,
    total: 0,
    business: 0
  }
}

export function compareMaps(
  baseline: unknown,
  current: unknown,
  options: { baselineLabel?: string; currentLabel?: string } = {}
): DiffReport {
  if (baseline === null || baseline === undefined)
    throw new DiffInputError('BASELINE_MISSING', '缺少基线导图，无法比较')
  const before = readMap(baseline)
  const after = readMap(current)
  if (before.mapId !== after.mapId)
    throw new DiffInputError(
      'MAP_ID_MISMATCH',
      '两份导图的图 ID 不一致，拒绝比较 · ' + before.mapId + ' ≠ ' + after.mapId
    )

  const changes: DiffChange[] = []
  const nodeChanges = new Map<string, string[]>()
  const add = (
    kind: DiffKind,
    uid: string | undefined,
    message: string,
    values: Partial<Pick<DiffChange, 'before' | 'after' | 'beforePath' | 'afterPath' | 'from' | 'to'>> = {}
  ) => {
    const id = kind + ':' + (uid || 'edge') + ':' + changes.length
    changes.push({ id, kind, ...(uid ? { uid } : {}), message, ...values })
    if (uid) nodeChanges.set(uid, [...(nodeChanges.get(uid) || []), id])
  }

  const nodeIds = [...new Set([...before.order, ...after.order])]
  for (const uid of nodeIds) {
    const oldNode = before.nodes.get(uid)
    const newNode = after.nodes.get(uid)
    if (!oldNode) {
      add('added', uid, '新增节点', { after: newNode?.title, afterPath: newNode?.path })
      continue
    }
    if (!newNode) {
      add('removed', uid, '删除节点', { before: oldNode.title, beforePath: oldNode.path })
      continue
    }
    if (oldNode.title !== newNode.title)
      add('title', uid, '标题变化', { before: oldNode.title, after: newNode.title, beforePath: oldNode.path, afterPath: newNode.path })
    if (oldNode.parentUid !== newNode.parentUid)
      add('move', uid, '移动到其他父节点', {
        before: oldNode.parentUid || '根节点',
        after: newNode.parentUid || '根节点',
        beforePath: oldNode.path,
        afterPath: newNode.path
      })
    else if (oldNode.index !== newNode.index)
      add('order', uid, '同级顺序变化', {
        before: String(oldNode.index + 1),
        after: String(newNode.index + 1),
        beforePath: oldNode.path,
        afterPath: newNode.path
      })
    if (oldNode.note !== newNode.note)
      add('note', uid, '备注变化', { before: display(oldNode.note), after: display(newNode.note), beforePath: oldNode.path, afterPath: newNode.path })
    if (oldNode.chapter !== newNode.chapter)
      add('chapter', uid, '章节引用变化', { before: display(oldNode.chapter), after: display(newNode.chapter), beforePath: oldNode.path, afterPath: newNode.path })
    if (oldNode.image !== newNode.image)
      add('image', uid, '图片内容变化', { before: display(oldNode.image), after: display(newNode.image), beforePath: oldNode.path, afterPath: newNode.path })
    if (oldNode.shape !== newNode.shape)
      add('shape', uid, '形状或节点样式变化', { before: display(oldNode.shape), after: display(newNode.shape), beforePath: oldNode.path, afterPath: newNode.path })
  }

  const oldEdges = new Map(before.edges.map(edge => [edgeKey(edge), edge]))
  const newEdges = new Map(after.edges.map(edge => [edgeKey(edge), edge]))
  const removedEdges = new Map<string, EdgeState>()
  const addedEdges = new Map<string, EdgeState>()
  for (const [key, edge] of oldEdges) if (!newEdges.has(key)) removedEdges.set(key, edge)
  for (const [key, edge] of newEdges) if (!oldEdges.has(key)) addedEdges.set(key, edge)

  const group = (values: Iterable<EdgeState>) => {
    const result = new Map<string, EdgeState[]>()
    for (const edge of values) result.set(pairKey(edge), [...(result.get(pairKey(edge)) || []), edge])
    return result
  }
  const oldByPair = group(removedEdges.values())
  const newByPair = group(addedEdges.values())
  for (const [key, oldGroup] of oldByPair) {
    const newGroup = newByPair.get(key)
    if (!newGroup || oldGroup.length !== 1 || newGroup.length !== 1) continue
    const oldEdge = oldGroup[0]
    const newEdge = newGroup[0]
    removedEdges.delete(edgeKey(oldEdge))
    addedEdges.delete(edgeKey(newEdge))
    add('edge-label', oldEdge.from, '连线标签变化', {
      from: newEdge.from,
      to: newEdge.to,
      before: oldEdge.from + ' → ' + oldEdge.to + (oldEdge.label ? ' · ' + oldEdge.label : ''),
      after: newEdge.from + ' → ' + newEdge.to + (newEdge.label ? ' · ' + newEdge.label : '')
    })
  }

  for (const reroute of after.reroutes) {
    const oldEdge = [...removedEdges.values()].find(edge =>
      edge.from === reroute.from && edge.to === reroute.oldTo &&
      (!reroute.label || edge.label === reroute.label)
    )
    const newEdge = [...addedEdges.values()].find(edge =>
      edge.from === reroute.from && edge.to === reroute.newTo &&
      (!reroute.label || edge.label === reroute.label)
    )
    if (!oldEdge || !newEdge) continue
    removedEdges.delete(edgeKey(oldEdge))
    addedEdges.delete(edgeKey(newEdge))
    add('reroute', reroute.from, '显式改道', {
      from: reroute.from,
      to: reroute.newTo,
      before: reroute.from + ' → ' + reroute.oldTo,
      after: reroute.from + ' → ' + reroute.newTo
    })
  }
  for (const edge of removedEdges.values())
    add('edge-removed', edge.from, '删除连线', { from: edge.from, to: edge.to, before: edge.from + ' → ' + edge.to + (edge.label ? ' · ' + edge.label : '') })
  for (const edge of addedEdges.values())
    add('edge-added', edge.from, '新增连线', { from: edge.from, to: edge.to, after: edge.from + ' → ' + edge.to + (edge.label ? ' · ' + edge.label : '') })

  const summary = emptySummary()
  for (const change of changes) summary[change.kind]++
  summary.total = changes.length
  summary.business = changes.filter(change => change.kind !== 'shape').length
  const nodes = nodeIds.map(uid => ({
    uid,
    ...(before.nodes.has(uid) ? { before: before.nodes.get(uid) } : {}),
    ...(after.nodes.has(uid) ? { after: after.nodes.get(uid) } : {}),
    changeIds: nodeChanges.get(uid) || []
  }))
  return {
    mapId: before.mapId,
    baseline: { label: options.baselineLabel, nodeCount: before.nodes.size },
    current: { label: options.currentLabel, nodeCount: after.nodes.size },
    nodes,
    changes,
    summary,
    zeroBusinessChange: summary.business === 0
  }
}

export const kindName: Record<DiffKind, string> = {
  added: '新增',
  removed: '删除',
  title: '标题',
  move: '移动',
  order: '顺序',
  note: '备注',
  chapter: '章节',
  image: '图片',
  shape: '样式',
  'edge-added': '新增连线',
  'edge-removed': '删除连线',
  'edge-label': '连线标签',
  reroute: '改道'
}
