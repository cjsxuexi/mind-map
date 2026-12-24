import { readRef, sameRef, validKey } from './wiki-ref.ts'
import type { WikiRef } from './wiki-ref.ts'

export type ReaderDocument = Record<string, unknown>
export type ReaderAccessMode = 'read' | 'edit'
export type CandidateField = 'text' | 'note' | 'wikiRefs'

export type ReaderPackage = {
  format: 'mind-map-reader'
  formatVersion: 1
  manifest: {
    mapId: string
    title: string
    mapVersion: string
    parentVersion?: string
    sourceCommit: string
    contentDigest: string
    provenance: WikiRef[]
    permissions: {
      readDigests: string[]
      editDigests: string[]
    }
  }
  map: ReaderDocument
}

export type ReaderBuildOptions = {
  mapVersion: string
  sourceCommit: string
  readTokens?: readonly string[]
  editTokens?: readonly string[]
  permissions?: {
    readDigests: readonly string[]
    editDigests: readonly string[]
  }
  allowedWikiRefs?: readonly WikiRef[]
  title?: string
  parentVersion?: string
}

export type CandidateChange = {
  uid: string
  field: CandidateField
  old: unknown
  value: unknown
}

export type ReaderCandidate = {
  format: 'mind-map-candidate'
  formatVersion: 1
  id: string
  status: 'pending' | 'approved' | 'rejected'
  base: {
    mapId: string
    mapVersion: string
    sourceCommit: string
    contentDigest: string
  }
  author: string
  reason: string
  changes: CandidateChange[]
  review?: {
    reviewer: string
    version: string
    sourceCommit: string
  }
}

type ObjectValue = Record<string, unknown>

const sensitiveKeys = new Set([
  'absolutepath',
  'candidate',
  'credentials',
  'filepath',
  'personal',
  'practice',
  'review',
  'reviewhistory',
  'reviewlog',
  'rootpath',
  'sourcepath',
  'study',
  'token'
])

const urlFields = new Set(['externallink', 'hyperlink', 'url'])
const candidateFields: readonly CandidateField[] = ['text', 'note', 'wikiRefs']

function object(value: unknown): ObjectValue | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as ObjectValue)
    : null
}

function clone<T>(value: T): T {
  return structuredClone(value)
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable)
  const row = object(value)
  if (!row) return value
  return Object.fromEntries(
    Object.keys(row)
      .sort()
      .map(key => [key, stable(row[key])])
  )
}

export function stableJson(value: unknown) {
  return JSON.stringify(stable(value))
}

async function digest(value: string) {
  const bytes = new TextEncoder().encode(value)
  const result = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(result), byte =>
    byte.toString(16).padStart(2, '0')
  ).join('')
}

export async function accessDigest(token: string) {
  if (typeof token !== 'string' || !token.trim())
    throw Error('访问凭据不能为空')
  return digest(token)
}

function safeString(value: string, path: string) {
  if (
    /(?:[A-Za-z]:[\\/]|\\\\|(?:https?|ftp|file):\/\/|javascript:)/i.test(
      value
    )
  )
    throw Error('阅读包包含未批准路径或外链 · ' + path)
  return value
}

function refAllowed(ref: WikiRef, allowed: readonly WikiRef[] | undefined) {
  return !!allowed?.some(item => sameRef(item, ref))
}

function sanitized(value: unknown, path: string, options: ReaderBuildOptions): unknown {
  if (typeof value === 'string') return safeString(value, path)
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value))
    return value
      .map((item, index) => sanitized(item, path + '[' + index + ']', options))
      .filter(item => item !== undefined)

  const source = value as ObjectValue
  const result: ObjectValue = {}
  for (const [key, raw] of Object.entries(source)) {
    const lower = key.toLowerCase()
    if (
      sensitiveKeys.has(lower) ||
      /^(?:review|study|practice|flashcard|personal|credential|secret|token)/.test(lower)
    )
      continue
    if (urlFields.has(lower)) continue
    if (key === 'wikiRefs') {
      if (raw === undefined || raw === null) continue
      if (!Array.isArray(raw)) throw Error('Wiki 引用格式无效 · ' + path + '.wikiRefs')
      const refs = raw.map(item => readRef(item))
      const denied = refs.find(ref => !refAllowed(ref, options.allowedWikiRefs))
      if (denied)
        throw Error('Wiki 引用未获准随阅读包发布 · ' + path + '.wikiRefs')
      result[key] = refs.map(ref => ({ ...ref }))
      continue
    }
    if (key === 'imgMap') {
      if (!object(raw)) throw Error('图片索引格式无效 · ' + path + '.imgMap')
      const images: ObjectValue = {}
      for (const [imageKey, image] of Object.entries(raw as ObjectValue)) {
        if (
          typeof image !== 'string' ||
          !/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(
            image
          )
        )
          throw Error('阅读包只允许内嵌图片 · ' + path + '.imgMap.' + imageKey)
        images[imageKey] = image
      }
      result[key] = images
      continue
    }
    const next = sanitized(raw, path + '.' + key, options)
    if (next !== undefined) result[key] = next
  }
  return result
}

function mapRoot(doc: ReaderDocument) {
  const root = object(doc.root)
  const data = object(root?.data)
  if (!root || !data || !Array.isArray(root.children))
    throw Error('阅读包需要完整的 SMM 根节点')
  return { root, data }
}

function mapIdOf(doc: ReaderDocument) {
  const { data } = mapRoot(doc)
  if (typeof data.mmMeta !== 'object' || !data.mmMeta)
    throw Error('阅读包缺少导图身份')
  const meta = data.mmMeta as ObjectValue
  if (!validKey(meta.mapId)) throw Error('阅读包缺少有效的导图 ID')
  return meta.mapId
}

function titleOf(doc: ReaderDocument) {
  const { data, root } = mapRoot(doc)
  if (typeof data.mmMeta === 'object' && data.mmMeta) {
    const title = (data.mmMeta as ObjectValue).title
    if (typeof title === 'string' && title.trim()) return title.trim()
  }
  const rootData = object(root.data)
  return typeof rootData?.text === 'string' && rootData.text.trim()
    ? rootData.text.trim()
    : '思维导图'
}

function provenance(doc: ReaderDocument) {
  const refs: WikiRef[] = []
  const visit = (node: unknown) => {
    const row = object(node)
    const data = object(row?.data)
    if (!row || !data) return
    if (Array.isArray(data.wikiRefs))
      for (const ref of data.wikiRefs) {
        const parsed = readRef(ref)
        if (!refs.some(item => sameRef(item, parsed))) refs.push(parsed)
      }
    if (Array.isArray(row.children)) row.children.forEach(visit)
  }
  const { root } = mapRoot(doc)
  visit(root)
  if (Array.isArray((root.data as ObjectValue).freeNodeTrees)) {
    ;((root.data as ObjectValue).freeNodeTrees as unknown[]).forEach(visit)
  }
  return refs
}

function validVersion(value: unknown, name: string) {
  if (!validKey(value)) throw Error(name + '无效')
  return value
}

function validCommit(value: unknown) {
  if (typeof value !== 'string' || !/^(?:[0-9a-f]{7,64}|working-tree)$/i.test(value))
    throw Error('来源提交必须是提交哈希或 working-tree')
  return value
}

export async function createReaderPackage(
  input: unknown,
  options: ReaderBuildOptions
): Promise<ReaderPackage> {
  if (!options.readTokens?.length && !options.permissions?.readDigests.length)
    throw Error('阅读包至少需要一个只读访问凭据')
  const raw = object(input)
  if (!raw) throw Error('导图数据格式无效')
  const clean = sanitized(clone(raw), '$', options) as ReaderDocument
  const mapId = mapIdOf(clean)
  const mapVersion = validVersion(options.mapVersion, '阅读包版本')
  const sourceCommit = validCommit(options.sourceCommit)
  const readDigests = options.permissions
    ? [...options.permissions.readDigests]
    : await Promise.all(options.readTokens!.map(accessDigest))
  const editDigests = await Promise.all((options.editTokens ?? []).map(accessDigest))
  const finalEditDigests = options.permissions
    ? [...options.permissions.editDigests]
    : editDigests
  const contentDigest = await digest(stableJson(clean))
  const pkg: ReaderPackage = {
    format: 'mind-map-reader',
    formatVersion: 1,
    manifest: {
      mapId,
      title: options.title || titleOf(clean),
      mapVersion,
      ...(options.parentVersion ? { parentVersion: options.parentVersion } : {}),
      sourceCommit,
      contentDigest,
      provenance: provenance(clean),
      permissions: { readDigests, editDigests: finalEditDigests }
    },
    map: clean
  }
  assertReaderPackageSafe(pkg)
  return pkg
}

export function assertReaderPackageSafe(pkg: ReaderPackage) {
  if (pkg.format !== 'mind-map-reader' || pkg.formatVersion !== 1)
    throw Error('阅读包格式不受支持')
  if (!pkg.manifest.permissions.readDigests.length)
    throw Error('阅读包没有只读访问凭据')
  const text = stableJson(pkg)
  if (/(?:[A-Za-z]:[\\/]|\\\\|(?:https?|ftp|file):\/\/|javascript:)/i.test(text))
    throw Error('阅读包包含内部绝对路径或未批准外链')
  return pkg
}

export async function canAccess(
  pkg: ReaderPackage,
  token: string,
  mode: ReaderAccessMode = 'read'
) {
  try {
    const value = await accessDigest(token)
    const list = mode === 'edit'
      ? pkg.manifest.permissions.editDigests
      : pkg.manifest.permissions.readDigests
    return list.includes(value)
  } catch {
    return false
  }
}

function rows(doc: ReaderDocument) {
  const result = new Map<string, ObjectValue>()
  const visit = (node: unknown) => {
    const row = object(node)
    const data = object(row?.data)
    if (!row || !data || typeof data.uid !== 'string')
      throw Error('候选基线包含无效节点 UID')
    if (result.has(data.uid)) throw Error('候选基线包含重复节点 UID')
    result.set(data.uid, data)
    if (Array.isArray(row.children)) row.children.forEach(visit)
  }
  const { root } = mapRoot(doc)
  visit(root)
  const free = object(root.data)?.freeNodeTrees
  if (Array.isArray(free)) free.forEach(visit)
  return result
}

function normalizeChange(raw: unknown, doc: ReaderDocument): CandidateChange {
  const item = object(raw)
  if (!item || typeof item.uid !== 'string' || !candidateFields.includes(item.field as CandidateField))
    throw Error('候选只允许按 UID 修改标题、备注或 Wiki 引用')
  const field = item.field as CandidateField
  const node = rows(doc).get(item.uid)
  if (!node) throw Error('候选目标 UID 不存在 · ' + item.uid)
  const old = field === 'wikiRefs' ? (item.old ?? []) : item.old ?? ''
  const value = field === 'wikiRefs' ? (item.value ?? []) : item.value
  if (typeof value !== 'string' && field !== 'wikiRefs')
    throw Error('候选新值必须是文本')
  if (field === 'wikiRefs') {
    if (!Array.isArray(old) || !Array.isArray(value)) throw Error('Wiki 候选值必须是数组')
    value.forEach(readRef)
  }
  const actual = field === 'wikiRefs' ? node[field] ?? [] : node[field] ?? ''
  if (stableJson(actual) !== stableJson(old)) throw Error('候选旧值与基线不符 · ' + item.uid)
  return { uid: item.uid, field, old: clone(old), value: clone(value) }
}

export async function createCandidate(
  pkg: ReaderPackage,
  request: unknown,
  options: { editorToken: string; author: string; reason?: string; id?: string }
): Promise<ReaderCandidate> {
  if (!(await canAccess(pkg, options.editorToken, 'edit')))
    throw Error('当前身份没有候选修改权限')
  if (!options.author?.trim()) throw Error('候选作者不能为空')
  const requestObject = object(request)
  if (!requestObject) throw Error('候选请求格式无效')
  if (requestObject.mapId !== pkg.manifest.mapId || requestObject.base !== pkg.manifest.contentDigest)
    throw Error('候选基线已过期')
  const reason = String(requestObject.reason ?? options.reason ?? '').trim()
  if (!reason) throw Error('候选必须说明修改理由')
  const changes = Array.isArray(requestObject.changes)
    ? requestObject.changes.map(item => normalizeChange(item, pkg.map))
    : [normalizeChange(requestObject, pkg.map)]
  if (!changes.length) throw Error('候选至少需要一项修改')
  const id = options.id || 'candidate-' + (await digest(stableJson({ reason, changes }))).slice(0, 16)
  return {
    format: 'mind-map-candidate',
    formatVersion: 1,
    id,
    status: 'pending',
    base: {
      mapId: pkg.manifest.mapId,
      mapVersion: pkg.manifest.mapVersion,
      sourceCommit: pkg.manifest.sourceCommit,
      contentDigest: pkg.manifest.contentDigest
    },
    author: options.author.trim(),
    reason,
    changes
  }
}

function applyChanges(doc: ReaderDocument, changes: readonly CandidateChange[]) {
  const next = clone(doc)
  const index = rows(next)
  for (const change of changes) {
    const node = index.get(change.uid)
    if (!node) throw Error('候选目标 UID 不存在 · ' + change.uid)
    const actual = change.field === 'wikiRefs' ? node[change.field] ?? [] : node[change.field] ?? ''
    if (stableJson(actual) !== stableJson(change.old))
      throw Error('候选旧值与当前版本不符 · ' + change.uid)
    node[change.field] = clone(change.value)
  }
  return next
}

export async function approveCandidate(
  pkg: ReaderPackage,
  candidate: ReaderCandidate,
  review: { reviewer: string; version: string; sourceCommit: string; reviewerToken?: string }
) {
  if (review.reviewerToken && !(await canAccess(pkg, review.reviewerToken, 'edit')))
    throw Error('审核身份没有候选采用权限')
  if (candidate.status !== 'pending') throw Error('候选已经处理，不能重复采用')
  if (
    candidate.base.mapId !== pkg.manifest.mapId ||
    candidate.base.mapVersion !== pkg.manifest.mapVersion ||
    candidate.base.contentDigest !== pkg.manifest.contentDigest
  )
    throw Error('候选基线已过期，请重新生成候选')
  if (!review.reviewer?.trim()) throw Error('审核人不能为空')
  const approved: ReaderCandidate = {
    ...clone(candidate),
    status: 'approved',
    review: {
      reviewer: review.reviewer.trim(),
      version: validVersion(review.version, '新阅读包版本'),
      sourceCommit: validCommit(review.sourceCommit)
    }
  }
  const approvedReview = approved.review
  if (!approvedReview) throw Error('审核信息缺失')
  const nextMap = applyChanges(pkg.map, approved.changes)
  const next = await createReaderPackage(nextMap, {
    mapVersion: approvedReview.version,
    parentVersion: pkg.manifest.mapVersion,
    sourceCommit: approvedReview.sourceCommit,
    permissions: pkg.manifest.permissions,
    title: pkg.manifest.title,
    allowedWikiRefs: pkg.manifest.provenance
  })
  return { package: next, candidate: approved }
}

export function rejectCandidate(pkg: ReaderCandidate, reviewer: string) {
  if (pkg.status !== 'pending') throw Error('候选已经处理，不能重复拒绝')
  if (!reviewer?.trim()) throw Error('审核人不能为空')
  return { ...clone(pkg), status: 'rejected' as const, review: undefined }
}
