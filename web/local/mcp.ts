import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { compareMaps } from './diff.ts'
import { readGitMap } from './git-source.ts'
import { label, moveNode, roots } from './model.mjs'
import { validateMap } from './validator.ts'

type RecordValue = Record<string, unknown>

export type McpConfig = {
  root: string
  aliases: Record<string, string>
  writable?: boolean
  maxMapBytes?: number
}

export type ToolCall = Record<string, unknown>

export type McpTool = {
  name: string
  description: string
  inputSchema: RecordValue
}

export class McpError extends Error {
  readonly code: string
  readonly details?: RecordValue

  constructor(code: string, message: string, details?: RecordValue) {
    super(message)
    this.name = 'McpError'
    this.code = code
    this.details = details
  }
}

type ResolvedMap = {
  alias: string
  relative: string
  file: string
}

type DeleteToken = {
  alias: string
  relative: string
  sha256: string
  gitHead: string | null
  expiresAt: number
}

type CurrentMap = {
  document: RecordValue
  text: string
  sha256: string
  gitHead: string
}

const aliasPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const maxDefaultBytes = 64 * 1024 * 1024
const writeFields = new Set(['text', 'note', 'shape', 'incoming', 'wikiRefs'])
const isRecord = (value: unknown): value is RecordValue =>
  !!value && typeof value === 'object' && !Array.isArray(value)

function fail(code: string, message: string, details?: RecordValue): never {
  throw new McpError(code, message, details)
}

function stringValue(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value) fail('INVALID_ARGUMENT', name + ' 必须是非空文字')
  return value
}

function optionalString(value: unknown, name: string): string | undefined {
  if (value === undefined || value === null) return undefined
  return stringValue(value, name)
}

function jsonClone(value: unknown): any {
  return structuredClone(value)
}

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex')
}

function parseJson(text: string, file: string): RecordValue {
  try {
    const value = JSON.parse(text.replace(/^\uFEFF/, ''))
    if (!isRecord(value)) fail('SCHEMA_INVALID', file + ' 必须是 JSON 对象')
    return value
  } catch (error) {
    if (error instanceof McpError) throw error
    fail('SCHEMA_INVALID', file + ' JSON 解析失败')
  }
}

function pathRelative(root: string, candidate: string): string {
  const relative = path.relative(root, candidate).replaceAll(path.sep, '/')
  if (!relative || relative === '..' || relative.startsWith('../') || path.isAbsolute(relative))
    fail('PATH_FORBIDDEN', '路径必须位于配置根目录内')
  return relative
}

function canonicalWithinRoot(root: string, candidate: string) {
  const probe = fs.existsSync(candidate) ? candidate : path.dirname(candidate)
  const real = fs.realpathSync.native(probe)
  const relative = path.relative(root, real)
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
    fail('PATH_FORBIDDEN', '路径必须位于配置根目录内')
}

function rejectReparsePoints(root: string, candidate: string) {
  const relative = path.relative(root, candidate)
  let current = root
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part)
    if (!fs.existsSync(current)) break
    const stat = fs.lstatSync(current)
    if (stat.isSymbolicLink()) fail('PATH_FORBIDDEN', '不允许通过符号链接访问导图')
  }
}

function safeRelative(value: unknown): string {
  const relative = stringValue(value, 'file').replaceAll('\\', '/')
  if (
    path.isAbsolute(relative) ||
    relative.includes('..') ||
    relative.includes(':') ||
    relative.split('/').some(part => !part || part === '.') ||
    !relative.toLowerCase().endsWith('.smm')
  )
    fail('PATH_FORBIDDEN', '只允许根目录内的相对 .smm 路径')
  return relative
}

function gitHead(root: string): string {
  try {
    return execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
      windowsHide: true
    }).trim()
  } catch {
    fail('GIT_UNAVAILABLE', '配置根目录不是可用的 Git 工作树')
  }
}

function gitHistory(root: string, relative: string, limit: number) {
  try {
    const output = execFileSync(
      'git',
      ['-C', root, 'log', '-n', String(limit), '--date=iso-strict', '--format=%H%x09%ad%x09%s', '--', relative],
      { encoding: 'utf8', windowsHide: true }
    )
    return output.trim().split(/\r?\n/).filter(Boolean).map(line => {
      const [hash, date, ...subject] = line.split('\t')
      return { hash, date, subject: subject.join('\t') }
})
  } catch {
    fail('GIT_UNAVAILABLE', '读取 Git 历史失败')
  }
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function truncate(value: string, max = 500): string {
  return value.length <= max ? value : value.slice(0, max - 1) + '…'
}

function page<T>(items: T[], cursor: unknown, pageSize: unknown) {
  const size = Math.min(100, Math.max(1, Number(pageSize) || 50))
  const offset = cursor === undefined || cursor === null || cursor === '' ? 0 : Number(cursor)
  if (!Number.isInteger(offset) || offset < 0) fail('INVALID_ARGUMENT', 'cursor 无效')
  const values = items.slice(offset, offset + size)
  return {
    items: values,
    nextCursor: offset + values.length < items.length ? String(offset + values.length) : null
  }
}

function nodeAt(doc: RecordValue, uid: string) {
  const found = mcpRows(doc).find(row => row.uid === uid)
  if (!found) fail('UID_NOT_FOUND', '找不到节点 ' + uid)
  return found
}

function mcpRows(doc: RecordValue) {
  const result: Array<{ node: any; parent: any; path: string[]; uid: string; generalization: boolean }> = []
  const visit = (node: any, parent: any, parentPath: string[]) => {
    if (!node?.data || !Array.isArray(node.children ?? [])) fail('SCHEMA_INVALID', '节点结构无效')
    const nextPath = parentPath.concat(label(node))
    result.push({ node, parent, path: nextPath, uid: node.data.uid, generalization: false })
    if (Array.isArray(node.data.generalization)) {
      for (const summary of node.data.generalization) {
        if (!summary || typeof summary !== 'object' || typeof summary.uid !== 'string') fail('SCHEMA_INVALID', '概要节点结构无效')
        result.push({
          node: { data: summary, children: [] },
          parent: node,
          path: nextPath.concat('概要', label({ data: summary })),
          uid: summary.uid,
          generalization: true
        })
      }
    }
    for (const child of node.children || []) visit(child, node, nextPath)
  }
  for (const root of roots(doc)) visit(root, null, [])
  return result
}

function mapId(doc: RecordValue): string {
  const id = (doc.root as RecordValue)?.data && ((doc.root as RecordValue).data as RecordValue).mmMeta
  const value = isRecord(id) ? id.mapId : undefined
  if (typeof value !== 'string' || !value) fail('SCHEMA_INVALID', '导图缺少 mapId')
  return value
}

function childData(text: string, note?: string): RecordValue {
  return {
    uid: crypto.randomUUID(),
    text,
    ...(note ? { note } : {})
  }
}

function expectedBase(input: ToolCall) {
  const base = isRecord(input.base) ? input.base : {}
  return {
    sha256: optionalString(base.sha256, 'base.sha256'),
    gitHead: optionalString(base.gitHead, 'base.gitHead')
  }
}

export const tools: McpTool[] = [
  { name: 'list_maps', description: '列出配置 allowlist 中的 .smm 文件', inputSchema: { type: 'object', properties: { cursor: { type: 'string' }, pageSize: { type: 'integer' } } } },
  { name: 'get_map', description: '读取导图元数据和节点概要，不返回图片字节', inputSchema: { type: 'object', required: ['alias'], properties: { alias: { type: 'string' }, cursor: { type: 'string' }, pageSize: { type: 'integer' } } } },
  { name: 'search_nodes', description: '按标题、备注或 UID 搜索节点', inputSchema: { type: 'object', required: ['alias', 'text'], properties: { alias: { type: 'string' }, text: { type: 'string' }, cursor: { type: 'string' }, pageSize: { type: 'integer' } } } },
  { name: 'get_node', description: '读取节点路径、有限子级、进出边和安全的备注摘要', inputSchema: { type: 'object', required: ['alias', 'uid'], properties: { alias: { type: 'string' }, uid: { type: 'string' } } } },
  { name: 'check_map', description: '使用 web/local 的同一套 SMM 校验规则', inputSchema: { type: 'object', required: ['alias'], properties: { alias: { type: 'string' } } } },
  { name: 'create_map', description: '在已登记且不存在的 .smm 别名位置创建文件', inputSchema: { type: 'object', required: ['alias', 'document'], properties: { alias: { type: 'string' }, document: { type: 'object' }, base: { type: 'object' } } } },
  { name: 'patch_map', description: '按 UID 原子应用显式节点或关系修改', inputSchema: { type: 'object', required: ['alias', 'base', 'ops'], properties: { alias: { type: 'string' }, base: { type: 'object' }, ops: { type: 'array' }, reason: { type: 'string' } } } },
  { name: 'delete_map', description: '对登记文件执行 dry-run 和确认删除', inputSchema: { type: 'object', required: ['alias', 'mode'], properties: { alias: { type: 'string' }, mode: { enum: ['dry-run', 'confirm'] }, token: { type: 'string' }, base: { type: 'object' } } } },
  { name: 'show_diff', description: '查看工作树相对 Git 基线的节点和文件差异', inputSchema: { type: 'object', required: ['alias'], properties: { alias: { type: 'string' }, ref: { type: 'string' } } } },
  { name: 'map_history', description: '查看登记文件的 Git 提交历史', inputSchema: { type: 'object', required: ['alias'], properties: { alias: { type: 'string' }, limit: { type: 'integer' } } } }
]

export class McpService {
  private readonly config: Required<McpConfig>
  private readonly tokens = new Map<string, DeleteToken>()

  constructor(config: McpConfig) {
    if (!path.isAbsolute(config.root)) fail('CONFIG_INVALID', 'root 必须是绝对路径')
    const root = fs.realpathSync.native(config.root)
    if (!fs.statSync(root).isDirectory()) fail('CONFIG_INVALID', 'root 必须是目录')
    if (!isRecord(config.aliases) || !Object.keys(config.aliases).length)
      fail('CONFIG_INVALID', 'aliases 必须登记至少一个 .smm 文件')
    const aliases: Record<string, string> = {}
    for (const [alias, relativeValue] of Object.entries(config.aliases)) {
      if (!aliasPattern.test(alias)) fail('CONFIG_INVALID', '导图别名无效')
      const relative = safeRelative(relativeValue)
      const file = path.resolve(root, relative)
      pathRelative(root, file)
      canonicalWithinRoot(root, file)
      rejectReparsePoints(root, path.dirname(file))
      aliases[alias] = relative
    }
    this.config = {
      root,
      aliases,
      writable: config.writable === true,
      maxMapBytes: Number(config.maxMapBytes) > 0 ? Number(config.maxMapBytes) : maxDefaultBytes
    }
  }

  private resolve(input: ToolCall): ResolvedMap {
    const alias = stringValue(input.alias, 'alias')
    const relative = this.config.aliases[alias]
    if (!relative) fail('MAP_NOT_REGISTERED', '未登记导图别名 ' + alias)
    const file = path.resolve(this.config.root, relative)
    pathRelative(this.config.root, file)
    canonicalWithinRoot(this.config.root, file)
    rejectReparsePoints(this.config.root, path.dirname(file))
    if (fs.existsSync(file) && fs.realpathSync.native(file) !== file)
      fail('PATH_FORBIDDEN', '导图路径不能通过重定向访问')
    return { alias, relative, file }
  }

  private read(resolved: ResolvedMap): { document: RecordValue; text: string; sha256: string; gitHead: string } {
    if (!fs.existsSync(resolved.file)) fail('MAP_NOT_FOUND', '找不到导图文件 ' + resolved.alias)
    const stat = fs.statSync(resolved.file)
    if (stat.size > this.config.maxMapBytes) fail('MAP_TOO_LARGE', '导图超过大小限制')
    const text = fs.readFileSync(resolved.file, 'utf8')
    return { document: parseJson(text, resolved.relative), text, sha256: sha256(text), gitHead: gitHead(this.config.root) }
  }

  private ensureWritable() {
    if (!this.config.writable) fail('READ_ONLY', '当前 MCP 配置为只读')
  }

  private assertBase(resolved: ResolvedMap, expected: ToolCall): CurrentMap
  private assertBase(resolved: ResolvedMap, expected: ToolCall, exists: false): { gitHead: string; sha256: null }
  private assertBase(resolved: ResolvedMap, expected: ToolCall, exists = true): CurrentMap | { gitHead: string; sha256: null } {
    const base = expectedBase(expected)
    const actualHead = gitHead(this.config.root)
    if (base.gitHead && base.gitHead !== actualHead)
      fail('BASE_STALE', 'Git 基线已变化', { expected: base.gitHead, actual: actualHead })
    if (!exists) {
      if (fs.existsSync(resolved.file)) fail('BASE_STALE', '目标文件已经存在')
      return { gitHead: actualHead, sha256: null }
    }
    const current = this.read(resolved)
    if (base.sha256 && base.sha256 !== current.sha256)
      fail('BASE_STALE', '文件内容已变化', { expected: base.sha256, actual: current.sha256 })
    if (!base.sha256 || !base.gitHead)
      fail('BASE_REQUIRED', '写操作必须提供 base.sha256 和 base.gitHead')
    return current
  }

  private write(resolved: ResolvedMap, document: RecordValue, previous: string) {
    const text = JSON.stringify(document, null, 2) + '\n'
    if (Buffer.byteLength(text) > this.config.maxMapBytes) fail('MAP_TOO_LARGE', '写入导图超过大小限制')
    if (previous) {
      if (!fs.existsSync(resolved.file) || fs.readFileSync(resolved.file, 'utf8') !== previous)
        fail('BASE_STALE', '写入前文件已被其他进程修改')
    } else if (fs.existsSync(resolved.file)) {
      fail('BASE_STALE', '写入前目标文件已经出现')
    }
    const temp = resolved.file + '.mcp-' + crypto.randomUUID() + '.tmp'
    try {
      fs.writeFileSync(temp, text, { encoding: 'utf8', flag: 'wx' })
      const reread = fs.readFileSync(temp, 'utf8')
      if (reread !== text) fail('WRITE_FAILED', '临时文件校验失败')
      fs.renameSync(temp, resolved.file)
    } catch (error) {
      try { if (fs.existsSync(temp)) fs.unlinkSync(temp) } catch {}
      if (error instanceof McpError) throw error
      fail('WRITE_FAILED', '写入导图失败')
    }
    return { previousSha256: sha256(previous), sha256: sha256(text), bytes: Buffer.byteLength(text) }
  }

  private summary(resolved: ResolvedMap, document: RecordValue, text: string, hash: string, head: string) {
    const meta = ((document.root as RecordValue)?.data as RecordValue)?.mmMeta
    const values = mcpRows(document).map(row => ({ uid: row.uid, title: label(row.node), path: row.path }))
    return {
      alias: resolved.alias,
      file: resolved.relative,
      mapId: isRecord(meta) && typeof meta.mapId === 'string' ? meta.mapId : null,
      formatVersion: isRecord(meta) ? meta.formatVersion ?? null : null,
      nodeCount: values.length,
      bytes: Buffer.byteLength(text),
      sha256: hash,
      gitHead: head,
      nodes: values
    }
  }

  private applyOps(document: RecordValue, operations: unknown) {
    if (!Array.isArray(operations) || !operations.length) fail('INVALID_ARGUMENT', 'ops 必须是非空数组')
    const doc = jsonClone(document) as RecordValue
    const touched: string[] = []
    for (const raw of operations) {
      if (!isRecord(raw)) fail('INVALID_ARGUMENT', '操作必须是对象')
      const op = stringValue(raw.op, 'op')
      if (op === 'set') {
        const uid = stringValue(raw.uid, 'uid')
        const field = stringValue(raw.field, 'field')
        if (!writeFields.has(field)) fail('FIELD_FORBIDDEN', '字段不在允许列表中 ' + field)
        const row = nodeAt(doc, uid)
        const current = row.node.data[field]
        if (JSON.stringify(current ?? '') !== JSON.stringify(raw.old ?? '')) fail('OLD_VALUE_MISMATCH', '节点旧值不匹配 ' + uid)
        if (field === 'text' || field === 'note' || field === 'shape') {
          if (typeof raw.value !== 'string') fail('INVALID_ARGUMENT', field + ' 必须是文字')
          row.node.data[field] = raw.value
        } else if (field === 'incoming') {
          if (!isRecord(raw.value)) fail('INVALID_ARGUMENT', 'incoming 必须是对象')
          row.node.data[field] = jsonClone(raw.value)
        } else if (field === 'wikiRefs') {
          if (!Array.isArray(raw.value)) fail('INVALID_ARGUMENT', 'wikiRefs 必须是数组')
          row.node.data[field] = jsonClone(raw.value)
        }
        touched.push(uid)
      } else if (op === 'add_child') {
        const parentUid = stringValue(raw.parentUid, 'parentUid')
        const row = nodeAt(doc, parentUid)
        if (row.generalization) fail('OPERATION_FORBIDDEN', '概要节点不能添加子节点')
        const text = stringValue(raw.text, 'text')
        const child = { data: childData(text, optionalString(raw.note, 'note')), children: [] as RecordValue[] }
        ;(row.node.children ??= []).push(child)
        touched.push(parentUid, child.data.uid as string)
      } else if (op === 'move') {
        const uid = stringValue(raw.uid, 'uid')
        const parentUid = stringValue(raw.parentUid, 'parentUid')
        const source = nodeAt(doc, uid)
        const destination = nodeAt(doc, parentUid)
        if (source.generalization || destination.generalization) fail('OPERATION_FORBIDDEN', '概要节点不能移动')
        moveNode(doc, uid, parentUid)
        touched.push(uid, parentUid)
      } else if (op === 'reroute') {
        const from = stringValue(raw.from, 'from')
        const oldTo = stringValue(raw.oldTo, 'oldTo')
        const newTo = stringValue(raw.newTo, 'newTo')
        nodeAt(doc, from)
        nodeAt(doc, oldTo)
        nodeAt(doc, newTo)
        const rootData = (doc.root as RecordValue).data as RecordValue
        const meta = rootData.mmMeta
        if (!isRecord(meta) || !Array.isArray(meta.edges)) fail('EDGE_INVALID', '导图没有可编辑的显式关系线')
        const edge = meta.edges.find(item => isRecord(item) && item.from === from && item.to === oldTo)
        if (!edge) fail('EDGE_INVALID', '找不到要改道的关系线')
        edge.to = newTo
        if (typeof raw.label === 'string') edge.label = raw.label
        const reroutes = Array.isArray(meta.reroutes) ? meta.reroutes : []
        reroutes.push({ from, oldTo, newTo, ...(typeof raw.label === 'string' ? { label: raw.label } : {}) })
        meta.reroutes = reroutes
        touched.push(from, oldTo, newTo)
      } else {
        fail('OPERATION_FORBIDDEN', '不支持的操作 ' + op)
      }
    }
    return { document: doc, touched: [...new Set(touched)] }
  }

  call(name: string, input: ToolCall = {}): RecordValue {
    switch (name) {
      case 'list_maps': return this.listMaps(input)
      case 'get_map': return this.getMap(input)
      case 'search_nodes': return this.searchNodes(input)
      case 'get_node': return this.getNode(input)
      case 'check_map': return this.checkMap(input)
      case 'create_map': return this.createMap(input)
      case 'patch_map': return this.patchMap(input)
      case 'delete_map': return this.deleteMap(input)
      case 'show_diff': return this.showDiff(input)
      case 'map_history': return this.history(input)
      default: fail('METHOD_NOT_FOUND', '不存在的 MCP 工具 ' + name)
    }
  }

  private listMaps(input: ToolCall) {
    const values = Object.entries(this.config.aliases).map(([alias, relative]) => {
      const file = path.join(this.config.root, relative)
      if (!fs.existsSync(file)) return { alias, file: relative, exists: false }
      const text = fs.readFileSync(file, 'utf8')
      const doc = parseJson(text, relative)
      return { alias, file: relative, exists: true, mapId: mapId(doc), bytes: Buffer.byteLength(text), sha256: sha256(text) }
    }).sort((a, b) => a.alias.localeCompare(b.alias))
    return page(values, input.cursor, input.pageSize)
  }

  private getMap(input: ToolCall) {
    const resolved = this.resolve(input)
    const current = this.read(resolved)
    const result = this.summary(resolved, current.document, current.text, current.sha256, current.gitHead)
    const selected = page(result.nodes, input.cursor, input.pageSize)
    return { ...result, nodes: selected.items, nextCursor: selected.nextCursor }
  }

  private searchNodes(input: ToolCall) {
    const resolved = this.resolve(input)
    const current = this.read(resolved)
    const query = stringValue(input.text, 'text').toLocaleLowerCase()
    const values = mcpRows(current.document).filter(row => {
      const data = row.node.data as RecordValue
      return row.uid.toLocaleLowerCase() === query || label(row.node).toLocaleLowerCase().includes(query) || textOf(data.note ?? data.notes).toLocaleLowerCase().includes(query)
    }).map(row => ({ uid: row.uid, title: label(row.node), path: row.path, mapId: mapId(current.document) }))
    return { ...page(values, input.cursor, input.pageSize), sha256: current.sha256, gitHead: current.gitHead }
  }

  private getNode(input: ToolCall) {
    const resolved = this.resolve(input)
    const current = this.read(resolved)
    const uid = stringValue(input.uid, 'uid')
    const row = nodeAt(current.document, uid)
    const data = row.node.data as RecordValue
    const rootData = (current.document.root as RecordValue).data as RecordValue
    const edges = isRecord(rootData.mmMeta) && Array.isArray(rootData.mmMeta.edges) ? rootData.mmMeta.edges : []
    const outgoing = edges.filter(edge => isRecord(edge) && edge.from === uid).map(edge => ({ to: edge.to, label: edge.label ?? '', kind: edge.kind ?? '-->' }))
    const incoming = edges.filter(edge => isRecord(edge) && edge.to === uid).map(edge => ({ from: edge.from, label: edge.label ?? '', kind: edge.kind ?? '-->' }))
    return {
      alias: resolved.alias,
      mapId: mapId(current.document),
      uid,
      title: label(row.node),
      path: row.path,
      parentUid: row.parent?.data?.uid ?? null,
      children: (row.node.children || []).map((child: any) => ({ uid: child.data.uid, title: label(child) })),
      note: truncate(textOf(data.note ?? data.notes)),
      wikiRefs: Array.isArray(data.wikiRefs) ? jsonClone(data.wikiRefs) : [],
      image: typeof data.image === 'string' ? { key: data.image, size: isRecord(data.imageSize) ? data.imageSize : null } : null,
      incoming,
      outgoing,
      sha256: current.sha256,
      gitHead: current.gitHead
    }
  }

  private checkMap(input: ToolCall) {
    const resolved = this.resolve(input)
    const current = this.read(resolved)
    return { alias: resolved.alias, sha256: current.sha256, gitHead: current.gitHead, report: validateMap(current.document) }
  }

  private createMap(input: ToolCall) {
    this.ensureWritable()
    const resolved = this.resolve(input)
    this.assertBase(resolved, input, false)
    if (fs.existsSync(resolved.file)) fail('MAP_EXISTS', '目标导图已经存在')
    if (!isRecord(input.document)) fail('INVALID_ARGUMENT', 'document 必须是完整 .smm JSON 对象')
    const document = jsonClone(input.document) as RecordValue
    const report = validateMap(document)
    if (!report.ok) fail('SCHEMA_INVALID', '导图校验失败', { report: report as unknown as RecordValue })
    const text = JSON.stringify(document, null, 2) + '\n'
    const result = this.write(resolved, document, '')
    return { alias: resolved.alias, file: resolved.relative, mapId: mapId(document), ...result, gitHead: gitHead(this.config.root) }
  }

  private patchMap(input: ToolCall) {
    this.ensureWritable()
    const resolved = this.resolve(input)
    const current = this.assertBase(resolved, input)
    const { document, touched } = this.applyOps(current.document, input.ops)
    const report = validateMap(document)
    if (!report.ok) fail('SCHEMA_INVALID', '修改后导图校验失败', { report: report as unknown as RecordValue })
    const result = this.write(resolved, document, current.text)
    return { alias: resolved.alias, file: resolved.relative, mapId: mapId(document), touched, ...result, gitHead: gitHead(this.config.root), reason: optionalString(input.reason, 'reason') ?? '' }
  }

  private deleteMap(input: ToolCall) {
    this.ensureWritable()
    const resolved = this.resolve(input)
    const current = this.read(resolved)
    const mode = stringValue(input.mode, 'mode')
    if (mode === 'dry-run') {
      const token = crypto.randomUUID()
      this.tokens.set(token, { alias: resolved.alias, relative: resolved.relative, sha256: current.sha256, gitHead: current.gitHead, expiresAt: Date.now() + 5 * 60 * 1000 })
      return { mode, token, alias: resolved.alias, file: resolved.relative, mapId: mapId(current.document), sha256: current.sha256, gitHead: current.gitHead, expiresInSeconds: 300 }
    }
    if (mode !== 'confirm') fail('INVALID_ARGUMENT', 'mode 必须是 dry-run 或 confirm')
    const token = stringValue(input.token, 'token')
    const saved = this.tokens.get(token)
    if (!saved || saved.expiresAt < Date.now()) fail('CONFIRMATION_REQUIRED', '删除确认令牌无效或已过期')
    this.tokens.delete(token)
    if (saved.alias !== resolved.alias || saved.relative !== resolved.relative) fail('CONFIRMATION_REQUIRED', '删除确认目标不一致')
    this.assertBase(resolved, { base: { sha256: saved.sha256, gitHead: saved.gitHead } })
    fs.unlinkSync(resolved.file)
    return { mode, alias: resolved.alias, file: resolved.relative, deleted: true, sha256: saved.sha256, gitHead: saved.gitHead }
  }

  private showDiff(input: ToolCall) {
    const resolved = this.resolve(input)
    const current = this.read(resolved)
    const ref = optionalString(input.ref, 'ref') ?? 'HEAD'
    let baselineText: string
    try {
      baselineText = readGitMap(resolved.file, ref)
    } catch {
      fail('GIT_BASELINE_MISSING', '找不到指定 Git 基线')
    }
    const baseline = parseJson(baselineText, resolved.relative)
    return { alias: resolved.alias, ref, sha256: current.sha256, gitHead: current.gitHead, report: compareMaps(baseline, current.document, { baselineLabel: ref, currentLabel: 'working-tree' }) }
  }

  private history(input: ToolCall) {
    const resolved = this.resolve(input)
    const limit = Math.min(50, Math.max(1, Number(input.limit) || 10))
    return { alias: resolved.alias, file: resolved.relative, commits: gitHistory(this.config.root, resolved.relative, limit) }
  }
}
