import { readRef } from './wiki-ref.ts'

export type Severity = 'error' | 'warning' | 'info'
export type ValidationStatus =
  | 'verified'
  | 'unverified'
  | 'unauthorized'
  | 'invalid'

export type WikiChapterIndex = {
  repo: string
  path: string
  heading: string
  version?: string
  line?: number
  duplicate?: boolean
}

export type WikiIndex = {
  chapters: WikiChapterIndex[]
  problems?: string[]
}

export type ValidationIssue = {
  severity: Severity
  rule: string
  message: string
  path: string
  uid?: string
  fix: string
}

export type ValidationReport = {
  ok: boolean
  status: ValidationStatus
  mapId?: string
  errors: ValidationIssue[]
  warnings: ValidationIssue[]
  issues: ValidationIssue[]
  wiki: {
    indexed: boolean
    verified: number
    unauthorized: number
  }
}

type RecordValue = Record<string, unknown>
type NodeRecord = {
  node: RecordValue
  data: RecordValue
  path: string
  uid?: string
  title: string
}
type Identity = { path: string; uid: string; kind: 'node' | 'generalization' }

type Options = { wikiIndex?: WikiIndex | null }

const isRecord = (value: unknown): value is RecordValue =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const childPath = (path: string, key: string, index?: number) =>
  path + '.' + key + (index === undefined ? '' : '[' + index + ']')

const textOf = (value: unknown) =>
  typeof value === 'string'
    ? value.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
    : ''

const imageData = (value: unknown) =>
  typeof value === 'string' &&
  /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/]+={0,2}$/i.test(value)

const sameSource = (a: WikiChapterIndex, b: { repo: string; version?: string; path: string }) =>
  a.repo === b.repo &&
  a.version === b.version &&
  a.path === b.path

function normalizeIndex(value: WikiIndex | null | undefined): WikiIndex | null {
  if (value === null || value === undefined) return null
  if (!isRecord(value) || !Array.isArray(value.chapters)) return null
  return {
    chapters: value.chapters.filter(isRecord) as WikiChapterIndex[],
    problems: Array.isArray(value.problems)
      ? value.problems.filter(x => typeof x === 'string')
      : []
  }
}

export function validateMap(input: unknown, options: Options = {}): ValidationReport {
  const issues: ValidationIssue[] = []
  const nodes: NodeRecord[] = []
  const identities = new Map<string, Identity>()
  const visibleUids = new Set<string>()
  const titles = new Map<string, NodeRecord[]>()
  const wikiIndex = normalizeIndex(options.wikiIndex)
  const invalidWikiIndex =
    options.wikiIndex !== undefined &&
    options.wikiIndex !== null &&
    (!isRecord(options.wikiIndex) || !Array.isArray(options.wikiIndex.chapters))
  const add = (
    rule: string,
    severity: Severity,
    message: string,
    path: string,
    fix: string,
    uid?: string
  ) => {
    issues.push({ severity, rule, message, path, fix, ...(uid ? { uid } : {}) })
  }

  if (!isRecord(input)) {
    add('MAP001', 'error', '导图必须是 JSON 对象', '$', '提供完整的 .smm JSON 文件')
    return finish(issues, undefined, null, 0, 0)
  }
  const root = input.root
  if (!isRecord(root)) {
    add('MAP001', 'error', '缺少 root 根节点', '$.root', '添加一个包含 data 和 children 的根节点')
    return finish(issues, undefined, null, 0, 0)
  }

  const rootData = root.data
  if (!isRecord(rootData)) {
    add('NODE001', 'error', '根节点缺少对象形式的 data', '$.root.data', '为根节点添加 data 对象')
    return finish(issues, undefined, null, 0, 0)
  }

  const meta = rootData.mmMeta
  let mapId: string | undefined
  if (meta !== undefined && !isRecord(meta)) {
    add('META001', 'error', 'mmMeta 必须是对象', '$.root.data.mmMeta', '保留或修复 mmMeta 对象')
  } else if (isRecord(meta)) {
    if (meta.formatVersion === undefined) {
      add('META002', 'warning', '缺少格式版本，将按旧图升级入口处理', '$.root.data.mmMeta.formatVersion', '升级后另存完整 .smm，避免覆盖旧文件')
    } else if (meta.formatVersion !== 1) {
      add('META003', 'error', '不支持的格式版本 ' + String(meta.formatVersion), '$.root.data.mmMeta.formatVersion', '改用 formatVersion 1 或只读打开')
    }
    if (meta.mapId === undefined) {
      add('META004', 'warning', '缺少稳定图 ID，将在升级时生成', '$.root.data.mmMeta.mapId', '升级后另存完整 .smm')
    } else if (typeof meta.mapId !== 'string' || !meta.mapId.trim()) {
      add('META005', 'error', 'mapId 必须是非空字符串', '$.root.data.mmMeta.mapId', '设置稳定且非空的 mapId')
    } else {
      mapId = meta.mapId
    }
  } else {
    add('META002', 'warning', '缺少格式版本，将按旧图升级入口处理', '$.root.data.mmMeta.formatVersion', '升级后另存完整 .smm，避免覆盖旧文件')
    add('META004', 'warning', '缺少稳定图 ID，将在升级时生成', '$.root.data.mmMeta.mapId', '升级后另存完整 .smm')
  }

  const imgMap = rootData.imgMap
  if (imgMap !== undefined && !isRecord(imgMap)) {
    add('IMG001', 'error', '图片索引 imgMap 必须是对象', '$.root.data.imgMap', '将图片键映射到 data:image/...;base64,... 内容')
  }

  const addIdentity = (
    data: RecordValue,
    dataPath: string,
    kind: 'node' | 'generalization',
    ownerUid?: string
  ) => {
    const uidPath = childPath(dataPath, 'uid')
    const raw = data.uid
    if (raw === undefined || raw === null || raw === '') {
      add('UID001', 'warning', '缺少节点 UID，将按旧图升级入口处理', uidPath, '升级后为节点分配稳定 UID', ownerUid)
      return undefined
    }
    if (typeof raw !== 'string' || !raw.trim()) {
      add('UID002', 'error', 'UID 必须是非空字符串', uidPath, '使用唯一、非空的字符串 UID', ownerUid)
      return undefined
    }
    const uid = raw
    const first = identities.get(uid)
    if (first) {
      add(
        'UID003',
        'error',
        'UID 重复，首次出现于 ' + first.path,
        uidPath,
        '为重复节点或跨树节点分配不同 UID',
        uid
      )
    } else {
      identities.set(uid, { path: uidPath, uid, kind })
    }
    if (kind === 'node') visibleUids.add(uid)
    return uid
  }

  const checkImage = (data: RecordValue, dataPath: string, uid?: string) => {
    if (data.image === undefined || data.image === null || data.image === '') return
    const imagePath = childPath(dataPath, 'image')
    if (typeof data.image !== 'string') {
      add('IMG002', 'error', '图片键必须是字符串', imagePath, '使用 imgMap 中的键或内嵌 data:image URL', uid)
      return
    }
    if (imageData(data.image)) return
    if (!isRecord(imgMap) || typeof imgMap[data.image] !== 'string') {
      add('IMG003', 'error', '图片键未在 imgMap 中找到', imagePath, '补齐对应图片，或移除失效图片键', uid)
      return
    }
    if (!imageData(imgMap[data.image])) {
      add('IMG004', 'error', 'imgMap 中的图片内容不是受支持的内嵌图片', childPath('$.root.data.imgMap', data.image), '保存为 PNG、JPEG、GIF 或 WebP 的 data URL', uid)
    }
  }

  const checkWiki = (data: RecordValue, dataPath: string, uid?: string) => {
    if (data.wikiRefs === undefined || data.wikiRefs === null) return [] as RecordValue[]
    const refsPath = childPath(dataPath, 'wikiRefs')
    if (!Array.isArray(data.wikiRefs)) {
      add('WIKI001', 'error', 'wikiRefs 必须是数组', refsPath, '使用 [{ repo, path, heading, version? }] 结构', uid)
      return [] as RecordValue[]
    }
    const refs: RecordValue[] = []
    data.wikiRefs.forEach((raw, index) => {
      const refPath = childPath(refsPath, '', index).replace('.[' , '[')
      try {
        const ref = readRef(raw)
        refs.push(ref as unknown as RecordValue)
        const indexed = wikiIndex
        if (!indexed) return
        const source = indexed.chapters.filter(chapter => sameSource(chapter, ref))
        const exact = source.filter(chapter => chapter.heading === ref.heading)
        if (!source.length) {
          add('WIKI003', 'error', 'Wiki 文件未授权或未建立索引', refPath, '在 Wiki 索引中授权并登记该 repo/path', uid)
        } else if (!exact.length) {
          add('WIKI004', 'error', 'Wiki 标题不存在或已改名', refPath, '更新为索引中的完整标题', uid)
        } else if (exact.length > 1 || exact.some(chapter => chapter.duplicate)) {
          add('WIKI005', 'error', 'Wiki 标题重复，无法唯一定位', refPath, '改用唯一标题或修复 Wiki 标题索引', uid)
        }
      } catch {
        add('WIKI002', 'error', 'Wiki 引用格式无效，路径必须是安全的相对 .md 路径', refPath, '修复 repo、path、heading 和可选 version', uid)
      }
    })
    return refs
  }

  const visit = (raw: unknown, nodePath: string) => {
    if (!isRecord(raw)) {
      add('NODE001', 'error', '节点必须是对象', nodePath, '使用 { data, children } 节点结构')
      return
    }
    const data = raw.data
    if (!isRecord(data)) {
      add('NODE001', 'error', '节点缺少对象形式的 data', childPath(nodePath, 'data'), '为节点添加 data 对象')
      return
    }
    const uid = addIdentity(data, childPath(nodePath, 'data'), 'node')
    const title = textOf(data.text)
    if (data.text === undefined || data.text === null) {
      add('NODE002', 'error', '节点缺少标题 text', childPath(nodePath, 'data.text'), '为节点提供非空标题', uid)
    } else if (typeof data.text !== 'string') {
      add('NODE002', 'error', '节点标题 text 必须是字符串', childPath(nodePath, 'data.text'), '将标题转换为字符串', uid)
    } else if (!title) {
      add('NODE002', 'error', '节点标题不能为空', childPath(nodePath, 'data.text'), '为节点提供非空标题', uid)
    }
    const item: NodeRecord = { node: raw, data, path: nodePath, ...(uid ? { uid } : {}), title }
    nodes.push(item)
    if (title) titles.set(title, [...(titles.get(title) || []), item])
    checkImage(data, childPath(nodePath, 'data'), uid)
    checkWiki(data, childPath(nodePath, 'data'), uid)

    const generalization = data.generalization
    if (generalization !== undefined && generalization !== null) {
      const values = Array.isArray(generalization) ? generalization : [generalization]
      values.forEach((value, index) => {
        const valuePath = childPath(childPath(nodePath, 'data'), 'generalization', Array.isArray(generalization) ? index : undefined)
        if (!isRecord(value)) {
          add('NODE003', 'error', '概括节点必须是对象', valuePath, '修复 generalization 的节点结构', uid)
          return
        }
        addIdentity(value, valuePath, 'generalization', uid)
      })
    }

    const children = raw.children
    if (children !== undefined && children !== null && !Array.isArray(children)) {
      add('NODE004', 'error', 'children 必须是数组', childPath(nodePath, 'children'), '使用 children: [] 表示没有子节点', uid)
      return
    }
    for (const [index, child] of (children || []).entries())
      visit(child, childPath(nodePath, 'children', index))
  }

  visit(root, '$.root')
  if (rootData.freeNodeTrees !== undefined && rootData.freeNodeTrees !== null) {
    if (!Array.isArray(rootData.freeNodeTrees)) {
      add('TREE001', 'error', 'freeNodeTrees 必须是数组', '$.root.data.freeNodeTrees', '使用数组保存其他画布的根节点')
    } else {
      rootData.freeNodeTrees.forEach((tree, index) =>
        visit(tree, childPath('$.root.data', 'freeNodeTrees', index))
      )
    }
  }

  for (const [title, rows] of titles) {
    if (rows.length < 2) continue
    for (const row of rows)
      add('NODE005', 'warning', '节点标题重复，后续修改请使用 UID 定位 · ' + title, childPath(row.path, 'data.text'), '使用节点 UID 进行编辑或重命名节点', row.uid)
  }

  const metaObject = isRecord(meta) ? meta : undefined
  const edges = metaObject?.edges
  if (edges !== undefined && edges !== null) {
    if (!Array.isArray(edges)) {
      add('EDGE001', 'error', 'mmMeta.edges 必须是数组', '$.root.data.mmMeta.edges', '使用 { from, to, label?, kind? } 关系对象数组')
    } else {
      edges.forEach((rawEdge, index) => {
        const edgePath = childPath('$.root.data.mmMeta', 'edges', index)
        if (!isRecord(rawEdge)) {
          add('EDGE002', 'error', '关系必须是对象', edgePath, '修复关系对象的 from 和 to 字段')
          return
        }
        const from = rawEdge.from
        const to = rawEdge.to
        if (typeof from !== 'string' || typeof to !== 'string') {
          add('EDGE003', 'error', '关系端点 from 和 to 必须是字符串', edgePath, '使用现有节点 UID 作为 from 和 to')
          return
        }
        if (!visibleUids.has(from))
          add('EDGE004', 'error', '关系起点不存在 · ' + from, childPath(edgePath, 'from'), '改为现有节点 UID 或删除该关系')
        if (!visibleUids.has(to))
          add('EDGE005', 'error', '关系终点不存在 · ' + to, childPath(edgePath, 'to'), '改为现有节点 UID 或删除该关系')
        if (rawEdge.label !== undefined && typeof rawEdge.label !== 'string')
          add('EDGE006', 'error', '关系 label 必须是字符串', childPath(edgePath, 'label'), '将关系标签转换为字符串')
        if (rawEdge.kind !== undefined && !['-->', '<-->', '-.->'].includes(rawEdge.kind as string))
          add('EDGE007', 'error', '关系 kind 不受支持 · ' + String(rawEdge.kind), childPath(edgePath, 'kind'), '使用 -->、<--> 或 -.->')
      })
    }
  }

  for (const row of nodes) {
    const dataPath = childPath(row.path, 'data')
    const targetFields: [string, string][] = [
      ['nodeLink', 'EDGE008'],
    ]
    for (const [field, rule] of targetFields) {
      if (row.data[field] === undefined || row.data[field] === null || row.data[field] === '') continue
      const fieldPath = childPath(dataPath, field)
      if (typeof row.data[field] !== 'string') {
        add(rule, 'error', field + ' 必须是字符串 UID', fieldPath, '使用现有节点 UID 或删除该字段', row.uid)
      } else if (!visibleUids.has(row.data[field])) {
        add(rule, 'error', field + ' 指向不存在的节点 · ' + row.data[field], fieldPath, '改为现有节点 UID 或删除该字段', row.uid)
      }
    }
    const targets = row.data.associativeLineTargets
    if (targets === undefined || targets === null) continue
    const targetsPath = childPath(dataPath, 'associativeLineTargets')
    if (!Array.isArray(targets)) {
      add('EDGE009', 'error', 'associativeLineTargets 必须是数组', targetsPath, '使用节点 UID 字符串数组', row.uid)
      continue
    }
    targets.forEach((target, index) => {
      const targetPath = childPath(targetsPath, '', index).replace('.[', '[')
      if (typeof target !== 'string' || !visibleUids.has(target))
        add('EDGE010', 'error', '关联线终点不存在 · ' + String(target), targetPath, '改为现有节点 UID 或删除该关联线', row.uid)
    })
  }

  if (!wikiIndex) {
    if (invalidWikiIndex)
      add('WIKI006', 'error', 'Wiki 标题索引格式无效', '$.wikiIndex.chapters', '提供包含 chapters 数组的索引文件')
    else
      add('WIKI000', 'warning', '未提供 Wiki 标题索引，引用状态为未核验', '$.root.data.wikiRefs', '在命令行传入 --wiki-index，或配置本机 Wiki 后重新校验')
  }

  const refs = nodes.flatMap(row => {
    const value = row.data.wikiRefs
    return Array.isArray(value) ? value : []
  })
  const indexed = !!wikiIndex
  let verified = 0
  let unauthorized = 0
  if (wikiIndex) {
    for (const raw of refs) {
      try {
        const ref = readRef(raw)
        const source = wikiIndex.chapters.filter(chapter => sameSource(chapter, ref))
        const exact = source.filter(chapter => chapter.heading === ref.heading)
        if (!source.length) unauthorized++
        else if (exact.length === 1 && !exact[0].duplicate) verified++
      } catch {}
    }
  }

  return finish(issues, mapId, wikiIndex, verified, unauthorized)
}

function finish(
  issues: ValidationIssue[],
  mapId: string | undefined,
  wikiIndex: WikiIndex | null,
  verified: number,
  unauthorized: number
): ValidationReport {
  const errors = issues.filter(issue => issue.severity === 'error')
  const warnings = issues.filter(issue => issue.severity === 'warning')
  let status: ValidationStatus = 'verified'
  if (errors.length) status = unauthorized ? 'unauthorized' : 'invalid'
  else if (!wikiIndex) status = 'unverified'
  return {
    ok: errors.length === 0,
    status,
    ...(mapId ? { mapId } : {}),
    errors,
    warnings,
    issues,
    wiki: { indexed: !!wikiIndex, verified, unauthorized }
  }
}

export const statusName: Record<ValidationStatus, string> = {
  verified: '已验证',
  unverified: '未核验',
  unauthorized: '未授权或未索引',
  invalid: '校验失败'
}

export const severityName: Record<Severity, string> = {
  error: '错误',
  warning: '警告',
  info: '提示'
}
