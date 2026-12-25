import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
const digest = s =>
  createHash('sha256')
    .update(s)
    .digest('hex')
const read = f => fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')
const parse = f => JSON.parse(read(f))
const check = (ok, msg) => {
  if (!ok) throw Error(msg)
}
const clean = s => s.replace(/^"|"$/g, '').replace(/<br\s*\/?>/gi, '\n')
export function extract(markdown, heading) {
  const lines = markdown.split(/\r?\n/)
  const matches = lines
    .map((s, i) => (s.match(/^#+\s+(.+?)\s*$/)?.[1] === heading ? i : -1))
    .filter(i => i >= 0)
  check(matches.length === 1, '章节缺失或重名')
  const start = matches[0],
    level = lines[start].match(/^#+/)[0].length
  const stop = lines.findIndex(
    (s, i) => i > start && new RegExp('^#{1,' + level + '}\\s').test(s)
  )
  const blocks = [
    ...lines
      .slice(start, stop < 0 ? undefined : stop)
      .join('\n')
      .matchAll(/^```mermaid\s*\n([\s\S]+?)^```\s*$/gm)
  ]
  check(blocks.length === 1, '该章节需要恰好一个 Mermaid 块')
  return blocks[0][1].trim()
}
export function convert(raw, file, heading, spec) {
  const { slug, title, labels = {}, notes = {}, left = [] } = spec
  check(/^[\w-]+$/.test(slug) && title, '需要唯一 slug 和标题')
  const nodes = new Map(),
    groups = [],
    edges = []
  const uid = id => slug + '-' + id
  const refs = [{ repo: 'wiki', path: file, heading }]
  const make = (id, text, role) => ({
    data: {
      uid: uid(id),
      text: labels[id] || text.replaceAll('\n', ' '),
      sourceId: id,
      sourceText: text,
      role,
      note: notes[id] || text,
      wikiRefs: refs
    },
    children: []
  })
  let group = null
  function decode(token) {
    const m = token.trim().match(/^(\w+)(?:([\[({]+)"([^"]*)"[\])}]+)?$/)
    check(m, '未识别节点 ' + token)
    const [, id, shape, text] = m
    if (text !== undefined) {
      check(!nodes.has(id), '重复声明 ' + id)
      const n = make(
        id,
        clean(text),
        shape === '{' ? 'decision' : shape === '[(' ? 'database' : 'topic'
      )
      nodes.set(id, n)
      group?.children.push(n)
    }
    return id
  }
  const [header, ...data] = raw.split(/\r?\n/)
  check(/^flowchart (LR|TD)$/.test(header), '仅支持 LR / TD')
  for (let line of data.map(s => s.trim()).filter(Boolean)) {
    if (line.startsWith('%%')) continue
    const sub = line.match(/^subgraph (\w+)\["(.+)"\]$/)
    if (sub) {
      check(!group, '暂不支持嵌套分组')
      group = make(sub[1], sub[2], 'group')
      groups.push(group)
    } else if (line === 'end') {
      check(group, '未预期的 end')
      group = null
    } else {
      const e = line.match(/^(.+?)\s+(<-->|-\.->|-->)(?:\|([^|]*)\|)?\s+(.+)$/)
      if (e)
        edges.push({
          from: uid(decode(e[1])),
          to: uid(decode(e[4])),
          label: clean(e[3] || ''),
          kind: e[2]
        })
      else decode(line)
    }
  }
  check(!group && nodes.size > 0, '图不完整')
  const byId = new Map([...nodes.values()].map(n => [n.data.uid, n]))
  const flow = !groups.length
  const palette = [
    ['#12675c', '#e0f4ee', '#67b4a1'],
    ['#9b5621', '#fff0df', '#eba75e'],
    ['#2f56a3', '#e6efff', '#82a6ec'],
    ['#116780', '#e2f5fa', '#68b5ca'],
    ['#6546a1', '#f0eaff', '#aa93dc'],
    ['#226842', '#e3f5e7', '#7cbd93'],
    ['#9a3d58', '#ffebf0', '#e596ab']
  ]
  function paint(n, i, strong) {
    const [color, fill, stroke] = palette[i]
    Object.assign(n.data, {
      color,
      fillColor: strong ? fill : '#ffffff',
      lineColor: stroke,
      borderColor: stroke,
      fontWeight: strong ? 'bold' : 'normal'
    })
  }
  const targets = new Set()
  for (const { from, to, label, kind } of edges) {
    const a = byId.get(from),
      b = byId.get(to)
    check(a && b, '缺失端点')
    targets.add(to)
    if (flow) {
      check(!b.data.incoming && kind === '-->', '无分组图需为单向树')
      b.data.incoming = { from, label }
      if (label) b.data.text = label + ' · ' + b.data.text
      a.children.push(b)
    } else {
      const d = a.data
      const ids = (d.associativeLineTargets ??= [])
      if (!ids.includes(to)) ids.push(to)
      const texts = (d.associativeLineText ??= {})
      texts[to] = [texts[to], kind === '<-->' ? '↔ ' + label : label]
        .filter(Boolean)
        .join(' / ')
      const style = (d.associativeLineStyle ??= {})
      style[to] = {
        associativeLineDasharray: kind === '-.->' ? '5,4' : 'none',
        associativeLineColor: '#607993'
      }
    }
  }
  let root
  if (flow) {
    const sources = [...byId.values()].filter(n => !targets.has(n.data.uid))
    check(sources.length === 1, '需要唯一流程入口')
    root = sources[0]
    for (const n of byId.values())
      if (n !== root)
        paint(
          n,
          n.data.role === 'decision' ? 2 : n.children.length ? 3 : 0,
          true
        )
    for (const [id, i] of Object.entries(spec.colors || {}))
      paint(nodes.get(id), i, true)
  } else {
    root = make('ROOT', title, 'overview')
    root.children = groups
    groups.forEach((g, i) => {
      g.data.dir = left.includes(g.data.sourceId) ? 'left' : 'right'
      paint(g, i % palette.length, true)
      g.children.forEach(n => paint(n, i % palette.length, false))
    })
  }
  const visited = new Set()
  function visit(n) {
    check(!visited.has(n.data.uid), '重复或循环节点')
    visited.add(n.data.uid)
    n.children.forEach(visit)
  }
  visit(root)
  check(
    [...byId.keys()].every(id => visited.has(id)),
    '存在未归组节点'
  )
  const count = nodes.size
  root.data.mmMeta = {
    mapId: slug,
    formatVersion: 1,
    title,
    source: refs[0],
    sourceDigest: digest(raw),
    direction: header.slice(-2),
    sourceCount: count,
    groups: groups.length,
    edges
  }
  const cfg = {
    lineStyle: flow ? 'straight' : 'curve',
    showLineMarker: flow,
    lineColor: '#8ba0b3',
    lineWidth: 1.6,
    paddingX: 13,
    paddingY: 7,
    backgroundColor: '#f8fafc',
    iconSize: 12,
    root: {
      color: '#fff',
      fillColor: '#163753',
      fontWeight: 'bold',
      fontSize: 18,
      borderRadius: 11,
      paddingX: 21,
      paddingY: 14
    },
    second: {
      fontSize: 15,
      marginX: flow ? 24 : 44,
      marginY: flow ? 32 : 18,
      borderRadius: 9
    },
    node: {
      fontSize: 14,
      marginX: flow ? 26 : 37,
      marginY: flow ? 31 : 8,
      borderRadius: 7,
      borderWidth: 1
    }
  }
  return {
    root,
    layout: flow ? 'organizationStructure' : 'mindMap',
    theme: { template: 'default', config: cfg },
    view: {
      transform: { scaleX: 1, scaleY: 1, translateX: 0, translateY: 0 },
      state: { scale: 1, x: 0, y: 0, sx: 0, sy: 0 }
    }
  }
}
function save(out, doc) {
  check(out.endsWith('.smm'), '需另存为 .smm')
  fs.writeFileSync(out, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' })
}
function main([action, file, ...args]) {
  const text = read(file)
  if (action === 'convert') {
    const [heading, profile, out] = args
    const spec = parse(profile)
    const doc = convert(extract(text, heading), spec.path, heading, spec)
    save(out, doc)
    const m = doc.root.data.mmMeta
    return {
      file: out,
      nodes: m.sourceCount,
      groups: m.groups,
      edges: m.edges.length,
      digest: m.sourceDigest
    }
  }
  const doc = JSON.parse(text),
    meta = doc.root.data.mmMeta
  const base = digest(text),
    nodes = new Map()
  function walk(n, p = []) {
    const { uid, text } = n.data
    check(uid && !nodes.has(uid), 'UID 重复或为空')
    nodes.set(uid, { uid, path: [...p, text], node: n })
    for (const child of n.children || []) walk(child, [...p, text])
  }
  walk(doc.root)
  for (const r of doc.root.data.freeNodeTrees || []) walk(r)
  if (action === 'find') {
    const q = args[0] || ''
    return {
      base,
      mapId: meta.mapId,
      hits: [...nodes.values()]
        .filter(r => r.uid === q || r.path.at(-1).includes(q))
        .slice(0, 30)
        .map(({ uid, path }) => ({ uid, path }))
    }
  }
  if (action === 'get') {
    const r = nodes.get(args[0])
    check(r, 'UID 不存在')
    return {
      base,
      mapId: meta.mapId,
      uid: r.uid,
      path: r.path,
      note: r.node.data.note,
      refs: r.node.data.wikiRefs,
      edges: (meta.edges || []).filter(e => e.from === r.uid || e.to === r.uid)
    }
  }
  check(action === 'candidate', 'convert | find | get | candidate')
  const [request, out] = args,
    op = parse(request)
  check(
    op.mapId === meta.mapId && op.base === base && op.reason,
    '基线失效或缺少依据'
  )
  const r = nodes.get(op.uid)
  check(
    r &&
      ['text', 'note'].includes(op.field) &&
      typeof op.value === 'string' &&
      (r.node.data[op.field] ?? '') === op.old,
    '目标或旧值不符'
  )
  r.node.data[op.field] = op.value
  check(digest(read(file)) === base, '基线已更新')
  save(out, doc)
  return { out, ...op }
}
function patchSame(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

function patchIndex(doc) {
  check(doc && doc.root && doc.root.data, 'SMM requires root.data')
  const nodes = new Map(), objects = new Set()
  const walk = (node, path, parent, canvas) => {
    check(node && node.data && Array.isArray(node.children), 'invalid node structure')
    check(!objects.has(node), 'node cycle detected')
    objects.add(node)
    const uid = node.data.uid
    check(typeof uid === 'string' && uid && !nodes.has(uid), 'duplicate or missing UID')
    const title = typeof node.data.text === 'string' ? node.data.text : ''
    const row = { uid, node, parent, path: [...path, title], canvas }
    nodes.set(uid, row)
    node.children.forEach(child => walk(child, row.path, node, canvas))
  }
  walk(doc.root, [], null, 'main')
  for (const tree of doc.root.data.freeNodeTrees || []) walk(tree, [], null, 'free')
  return nodes
}

function patchEdges(doc) {
  const meta = doc.root.data.mmMeta || (doc.root.data.mmMeta = {})
  return Array.isArray(meta.edges) ? meta.edges : []
}

function patchValidate(doc) {
  const nodes = patchIndex(doc)
  for (const edge of patchEdges(doc)) {
    check(typeof edge.from === 'string' && typeof edge.to === 'string', 'edge endpoints must be UIDs')
    check(nodes.has(edge.from) && nodes.has(edge.to), 'edge points to an unknown UID')
  }
  for (const row of nodes.values()) {
    const targets = row.node.data.associativeLineTargets || []
    check(Array.isArray(targets), 'associativeLineTargets must be an array')
    targets.forEach(uid => check(nodes.has(uid), 'associative line points to an unknown UID'))
  }
  return nodes
}

function patchDiff(before, after, path = '$', result = []) {
  if (patchSame(before, after)) return result
  if (before && after && typeof before === 'object' && typeof after === 'object' &&
      !Array.isArray(before) && !Array.isArray(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)])
    for (const key of [...keys].sort()) patchDiff(before[key], after[key], path + '.' + key, result)
    return result
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    const length = Math.max(before.length, after.length)
    for (let i = 0; i < length; i++) patchDiff(before[i], after[i], path + '[' + i + ']', result)
    return result
  }
  result.push({ path, old: before, value: after })
  return result
}

function patchOps(request) {
  if (Array.isArray(request.ops)) return request.ops
  return [request.op ? request : { op: 'set', ...request }]
}

function patchApply(source, request) {
  const doc = structuredClone(source)
  let nodes = patchValidate(doc)
  const changes = []
  const ops = patchOps(request)
  check(ops.length > 0, 'candidate requires at least one operation')
  for (const raw of ops) {
    check(raw && typeof raw === 'object', 'operation must be an object')
    const op = raw.op || 'set'
    if (op === 'set') {
      const uid = raw.uid
      const field = raw.field === 'title' ? 'text' : raw.field
      check(typeof uid === 'string' && (field === 'text' || field === 'note'), 'set only permits title/text or note')
      const row = nodes.get(uid)
      check(row, 'unknown target UID: ' + uid)
      const old = field === 'note' ? row.node.data.note ?? '' : row.node.data.text
      check(Object.prototype.hasOwnProperty.call(raw, 'old') && patchSame(old, raw.old), 'old value does not match: ' + uid)
      check(typeof raw.value === 'string', 'new value must be text: ' + uid)
      row.node.data[field] = raw.value
      changes.push({ op: 'set', uid, field: raw.field === 'title' ? 'title' : field, old, value: raw.value })
    } else if (op === 'add' || op === 'add-child') {
      const parentUid = raw.parentUid || raw.parent || raw.uid
      const childUid = raw.childUid || raw.newUid || raw.value?.uid
      const title = raw.title ?? raw.text ?? raw.value?.title ?? raw.value?.text
      const note = raw.note ?? raw.value?.note
      check(typeof parentUid === 'string' && typeof childUid === 'string' && typeof title === 'string', 'add requires parentUid, child UID, and title')
      check(!nodes.has(childUid), 'new UID already exists: ' + childUid)
      const parent = nodes.get(parentUid)
      check(parent, 'unknown parent UID: ' + parentUid)
      const child = { data: { uid: childUid, text: title }, children: [] }
      if (typeof note === 'string') child.data.note = note
      const index = raw.index === undefined ? parent.node.children.length : raw.index
      check(Number.isInteger(index) && index >= 0 && index <= parent.node.children.length, 'invalid child index')
      parent.node.children.splice(index, 0, child)
      changes.push({ op: 'add-child', uid: childUid, parentUid, value: { title, ...(typeof note === 'string' ? { note } : {}) } })
      nodes = patchValidate(doc)
    } else if (op === 'move' || op === 'move-subtree') {
      const uid = raw.uid
      const targetUid = raw.parentUid || raw.to || raw.targetUid
      const row = nodes.get(uid), target = nodes.get(targetUid)
      check(row && row.parent && target && targetUid !== uid, 'move source or target UID is invalid')
      let cursor = target
      while (cursor) {
        check(cursor.uid !== uid, 'cannot move a subtree into itself')
        cursor = cursor.parent ? nodes.get(cursor.parent.data.uid) : null
      }
      const oldParentUid = row.parent.data.uid
      if (raw.oldParentUid !== undefined) check(raw.oldParentUid === oldParentUid, 'old parent does not match: ' + uid)
      const index = raw.index === undefined ? target.node.children.length : raw.index
      check(Number.isInteger(index) && index >= 0 && index <= target.node.children.length, 'invalid move index')
      row.parent.children.splice(row.parent.children.indexOf(row.node), 1)
      target.node.children.splice(index, 0, row.node)
      changes.push({ op: 'move-subtree', uid, oldParentUid, parentUid: targetUid, index })
      nodes = patchValidate(doc)
    } else if (op === 'reroute' || op === 'change-edge') {
      const from = raw.from || raw.start
      const oldTo = raw.oldTo || raw.oldEnd || raw.to
      const to = raw.newTo || raw.newEnd || raw.target
      check(typeof from === 'string' && typeof oldTo === 'string' && typeof to === 'string', 'reroute requires from, oldTo, and newTo')
      check(nodes.has(from) && nodes.has(to), 'reroute points to an unknown UID')
      const matches = patchEdges(doc).filter(item => item.from === from && item.to === oldTo &&
        (raw.oldLabel === undefined || item.label === raw.oldLabel) &&
        (raw.oldKind === undefined || item.kind === raw.oldKind))
      check(matches.length === 1, matches.length ? 'matching old edge is ambiguous' : 'matching old edge was not found')
      const edge = matches[0]
      const old = { to: edge.to, label: edge.label, kind: edge.kind }
      edge.to = to
      if (raw.label !== undefined) edge.label = raw.label
      if (raw.kind !== undefined) edge.kind = raw.kind
      changes.push({ op: 'reroute', from, old, value: { to: edge.to, label: edge.label, kind: edge.kind } })
    } else throw Error('unsupported operation: ' + op)
  }
  patchValidate(doc)
  return { doc, changes, diff: patchDiff(source, doc) }
}

export function patchMain([action, file, ...args]) {
  if (action === 'reject') {
    const candidate = parse(file)
    check(candidate.format === 'mind-map-candidate' && candidate.status === 'pending', 'candidate is not pending')
    candidate.status = 'rejected'
    candidate.review = { reviewer: args[0] || 'rejected' }
    return candidate
  }
  const text = read(file)
  if (action === 'convert') return main([action, file, ...args])
  const sourceFile = action === 'replay' ? parse(file).source : file
  const sourceText = action === 'replay' ? read(sourceFile) : text
  const source = JSON.parse(sourceText)
  const nodes = patchValidate(source)
  const base = digest(sourceText)
  const meta = source.root.data.mmMeta || {}
  if (action === 'find') {
    const q = args[0] || ''
    return { base, mapId: meta.mapId, hits: [...nodes.values()].filter(row => row.uid === q || row.path.at(-1).includes(q)).slice(0, 30).map(row => ({ uid: row.uid, path: row.path, canvas: row.canvas })) }
  }
  if (action === 'get') {
    const row = nodes.get(args[0])
    check(row, 'unknown UID')
    return { base, mapId: meta.mapId, uid: row.uid, title: row.node.data.text, path: row.path, parentUid: row.parent?.data?.uid, children: row.node.children.map(child => ({ uid: child.data.uid, title: child.data.text })).slice(0, 30), note: row.node.data.note, refs: row.node.data.wikiRefs, image: row.node.data.image, source: meta.source, edges: patchEdges(source).filter(edge => edge.from === row.uid || edge.to === row.uid) }
  }
  if (action === 'diff') {
    const other = JSON.parse(read(args[0]))
    return { base, current: digest(read(args[0])), changes: patchDiff(source, other) }
  }
  check(action === 'candidate' || action === 'patch' || action === 'replay', 'convert | find | get | candidate | patch | diff | reject')
  const request = action === 'replay' ? parse(file) : parse(args[0])
  check(request.mapId === meta.mapId && request.base === base && String(request.reason || '').trim(), 'baseline digest, mapId, and reason are required')
  const result = patchApply(source, request)
  check(result.diff.length > 0, 'candidate has no changes')
  check(digest(read(sourceFile)) === request.base, 'source changed during preflight')
  const out = action === 'replay' ? args[0] : args[1]
  save(out, result.doc)
  const candidate = { format: 'mind-map-candidate', formatVersion: 1, status: 'pending', source: sourceFile, base: request.base, mapId: request.mapId, reason: request.reason, ops: patchOps(request), changes: result.changes, diff: result.diff }
  const candidateFile = out + '.candidate.json'
  fs.writeFileSync(candidateFile, JSON.stringify(candidate, null, 2) + String.fromCharCode(10), { flag: 'wx' })
  return { out, candidate: candidateFile, base: request.base, mapId: request.mapId, reason: request.reason, changes: result.changes, diffCount: result.diff.length }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    console.log(JSON.stringify(patchMain(process.argv.slice(2)), null, 2))
  } catch (e) {
    console.error(e.message)
    process.exitCode = 1
  }
}
