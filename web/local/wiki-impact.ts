import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { headings } from './wiki-markdown.ts'
import { readRef, validKey } from './wiki-ref.ts'
import type { WikiRef } from './wiki-ref.ts'
import {
  findSource,
  load,
  LookupError,
  sources
} from './wiki-source.ts'
import type { WikiSource } from './wiki-source.ts'

export type WikiBinding = {
  mapId: string
  nodeUid: string
  ref: WikiRef
}

type BindingGroup = Omit<WikiBinding, 'nodeUid'> & { nodeUids: string[] }

export type ImpactStatus =
  | 'changed'
  | 'renamed'
  | 'ambiguous'
  | 'deleted'
  | 'unauthorized'
  | 'no-baseline'

export type ImpactItem = {
  key: string
  mapId: string
  ref: WikiRef
  nodeUids: string[]
  pendingNodeUids: string[]
  status: ImpactStatus
  currentHeading?: string
  baselineLine: number
  currentLine?: number
  rebind: false
}

type Section = {
  heading: string
  line: number
  level: number
  endLine: number
  hash: string
  summary: string
}

type Snapshot = {
  key: string
  mapId: string
  ref: WikiRef
  nodeUids: string[]
  reviewedNodeUids: string[]
  documentVersion: string | null
  startLine: number
  endLine: number
  level: number
  contentHash: string
  summary: string
  capturedAt: string
}

type Store = { formatVersion: 1; snapshots: Snapshot[] }

const emptyStore = (): Store => ({ formatVersion: 1, snapshots: [] })

function key(mapId: string, ref: WikiRef) {
  return JSON.stringify([mapId, ref.repo, ref.version ?? '', ref.path, ref.heading])
}

function validMapId(value: unknown): value is string {
  return typeof value === 'string' && validKey(value)
}

function validUid(value: unknown): value is string {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 200 &&
    !/[\x00-\x1f]/.test(value)
}

function normalizeBindings(raw: unknown): BindingGroup[] {
  if (!Array.isArray(raw))
    throw new LookupError('Wiki 引用绑定列表无效', 'invalid')
  const grouped = new Map<string, BindingGroup>()
  for (const item of raw) {
    const value = (item ?? {}) as {
      mapId?: unknown
      nodeUid?: unknown
      ref?: unknown
    }
    if (!validMapId(value.mapId) || !validUid(value.nodeUid))
      throw new LookupError('Wiki 引用缺少有效的图 ID 或节点 UID', 'invalid')
    let ref: WikiRef
    try {
      ref = readRef(value.ref)
    } catch {
      throw new LookupError('Wiki 引用格式无效', 'invalid')
    }
    const itemKey = key(value.mapId, ref)
    const existing = grouped.get(itemKey)
    if (existing) {
      if (!existing.nodeUids.includes(value.nodeUid))
        existing.nodeUids.push(value.nodeUid)
    } else {
      grouped.set(itemKey, {
        mapId: value.mapId,
        ref,
        nodeUids: [value.nodeUid]
      })
    }
  }
  return [...grouped.values()]
}

function section(text: string, row: { heading: string; line: number; level: number }, rows = headings(text)): Section {
  const lines = text.split('\n')
  const next = rows.find(
    other => other.line > row.line && other.level <= row.level
  )
  const endLine = next ? next.line - 1 : lines.length
  const body = lines.slice(row.line, endLine).join('\n')
  const plain = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[`*_>#~-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return {
    heading: row.heading,
    line: row.line,
    level: row.level,
    endLine,
    hash: createHash('sha256').update(body).digest('hex'),
    summary: plain.slice(0, 240)
  }
}

function currentSection(source: WikiSource, ref: WikiRef) {
  const text = load(source, ref.path)
  const rows = headings(text)
  const matches = rows.filter(row => row.heading === ref.heading)
  return { text, rows, matches, exact: matches.length === 1 ? section(text, matches[0], rows) : undefined }
}

function readStore(file: string): Store {
  if (!fs.existsSync(file)) return emptyStore()
  let value: unknown
  try {
    value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    throw new LookupError('Wiki 快照文件损坏，请移走后重新生成', 'config')
  }
  if (
    !value ||
    typeof value !== 'object' ||
    (value as Store).formatVersion !== 1 ||
    !Array.isArray((value as Store).snapshots)
  )
    throw new LookupError('Wiki 快照文件格式无效，请重新生成', 'config')
  return value as Store
}

function writeStore(file: string, store: Store) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = file + '.tmp-' + process.pid
  fs.writeFileSync(temp, JSON.stringify(store, null, 2) + '\n', 'utf8')
  fs.renameSync(temp, file)
}

function documentVersion(source: WikiSource) {
  return source.version ?? null
}

function publicSnapshot(snapshot: Snapshot) {
  return {
    key: snapshot.key,
    mapId: snapshot.mapId,
    ref: snapshot.ref,
    nodeUids: snapshot.nodeUids,
    startLine: snapshot.startLine,
    endLine: snapshot.endLine,
    level: snapshot.level,
    documentVersion: snapshot.documentVersion,
    capturedAt: snapshot.capturedAt
  }
}

export function normalizeWikiBindings(raw: unknown) {
  return normalizeBindings(raw).flatMap(({ mapId, ref, nodeUids }) =>
    nodeUids.map(nodeUid => ({ mapId, nodeUid, ref }))
  )
}

export function snapshotWiki(
  settings: unknown,
  rawBindings: unknown,
  storeFile: string
) {
  const all = sources(settings)
  const bindings = normalizeBindings(rawBindings)
  const now = new Date().toISOString()
  const next = new Map(readStore(storeFile).snapshots.map(item => [item.key, item]))
  const saved: Snapshot[] = []
  for (const binding of bindings) {
    const source = findSource(all, binding.ref)
    const current = currentSection(source, binding.ref)
    if (current.matches.length === 0)
      throw new LookupError('章节不存在或已改名，请重新选择完整标题', 'missing')
    if (current.matches.length !== 1)
      throw new LookupError('文件中有重复标题，无法唯一定位章节', 'ambiguous')
    const row = current.exact!
    const record: Snapshot = {
      key: key(binding.mapId, binding.ref),
      mapId: binding.mapId,
      ref: binding.ref,
      nodeUids: [...binding.nodeUids].sort(),
      reviewedNodeUids: [],
      documentVersion: documentVersion(source),
      startLine: row.line,
      endLine: row.endLine,
      level: row.level,
      contentHash: row.hash,
      summary: row.summary,
      capturedAt: now
    }
    next.set(record.key, record)
    saved.push(record)
  }
  writeStore(storeFile, { formatVersion: 1, snapshots: [...next.values()] })
  return { saved: saved.length, snapshots: saved.map(publicSnapshot) }
}

type Classification = Omit<ImpactItem, 'key' | 'mapId' | 'ref' | 'nodeUids' | 'pendingNodeUids'> & {
  unchanged?: boolean
}

function classify(snapshot: Snapshot, all: WikiSource[]): Classification {
  let source: WikiSource
  try {
    source = findSource(all, snapshot.ref)
  } catch (error) {
    if (error instanceof LookupError)
      return { status: 'unauthorized', baselineLine: snapshot.startLine, rebind: false }
    throw error
  }
  let current: ReturnType<typeof currentSection>
  try {
    current = currentSection(source, snapshot.ref)
  } catch (error) {
    if (error instanceof LookupError) {
      if (error.code === 'missing')
        return { status: 'deleted', baselineLine: snapshot.startLine, rebind: false }
      return { status: 'unauthorized', baselineLine: snapshot.startLine, rebind: false }
    }
    throw error
  }
  if (current.matches.length > 1)
    return { status: 'ambiguous', baselineLine: snapshot.startLine, rebind: false }
  if (current.matches.length === 1) {
    const currentRow = current.exact!
    return currentRow.hash === snapshot.contentHash
      ? {
          status: 'changed',
          baselineLine: snapshot.startLine,
          currentLine: currentRow.line,
          rebind: false,
          unchanged: true
        }
      : {
          status: 'changed',
          baselineLine: snapshot.startLine,
          currentLine: currentRow.line,
          rebind: false
        }
  }
  const renamed = current.rows
    .map(row => section(current.text, row, current.rows))
    .filter(row => row.hash === snapshot.contentHash)
  if (renamed.length === 1)
    return {
      status: 'renamed',
      baselineLine: snapshot.startLine,
      currentLine: renamed[0].line,
      currentHeading: renamed[0].heading,
      rebind: false
    }
  if (renamed.length > 1)
    return { status: 'ambiguous', baselineLine: snapshot.startLine, rebind: false }
  return { status: 'deleted', baselineLine: snapshot.startLine, rebind: false }
}

export function impactWiki(settings: unknown, rawBindings: unknown, storeFile: string) {
  const all = sources(settings)
  const bindings = normalizeBindings(rawBindings)
  const stored = readStore(storeFile).snapshots
  const byKey = new Map(stored.map(item => [item.key, item]))
  const items: ImpactItem[] = []
  for (const binding of bindings) {
    const itemKey = key(binding.mapId, binding.ref)
    const snapshot = byKey.get(itemKey)
    if (!snapshot) {
      items.push({
        key: itemKey,
        mapId: binding.mapId,
        ref: binding.ref,
        nodeUids: [...binding.nodeUids].sort(),
        pendingNodeUids: [...binding.nodeUids].sort(),
        status: 'no-baseline',
        baselineLine: 0,
        rebind: false
      })
      continue
    }
    const result = classify(snapshot, all)
    if (result.unchanged) continue
    const nodeUids = [...binding.nodeUids].sort()
    const pendingNodeUids = nodeUids.filter(uid => !snapshot.reviewedNodeUids.includes(uid))
    items.push({
      key: itemKey,
      mapId: binding.mapId,
      ref: binding.ref,
      nodeUids,
      pendingNodeUids,
      ...result
    })
  }
  return { checked: bindings.length, items }
}

export function reviewWiki(storeFile: string, raw: unknown) {
  const value = (raw ?? {}) as { mapId?: unknown; nodeUid?: unknown; ref?: unknown }
  if (!validMapId(value.mapId) || !validUid(value.nodeUid))
    throw new LookupError('复核请求缺少有效的图 ID 或节点 UID', 'invalid')
  const mapId = value.mapId
  const nodeUid = value.nodeUid
  let ref: WikiRef
  try {
    ref = readRef(value.ref)
  } catch {
    throw new LookupError('Wiki 引用格式无效', 'invalid')
  }
  const store = readStore(storeFile)
  const item = store.snapshots.find(snapshot => snapshot.key === key(mapId, ref))
  if (!item) throw new LookupError('没有找到该引用的快照基线', 'missing')
  if (!item.nodeUids.includes(nodeUid))
    throw new LookupError('该节点不在引用快照的反向索引中', 'invalid')
  if (!item.reviewedNodeUids.includes(nodeUid))
    item.reviewedNodeUids.push(nodeUid)
  writeStore(storeFile, store)
  return {
    reviewed: nodeUid,
    pendingNodeUids: item.nodeUids.filter(uid => !item.reviewedNodeUids.includes(uid))
  }
}
