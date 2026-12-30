import JSZip from 'jszip'
import xmlConvert from 'xml-js'
import { createUid, getImageSize } from '../utils/index'
import { jsonSheet, xmlSheets } from './xmindSource.ts'
import type { Relationship, Sheet, Topic } from './xmindSource.ts'

type Files = JSZip['files']
type SelectSheet = (sheets: unknown[]) => unknown
interface Identity {
  uid: string
  text: string
  richText: false
  xmindId?: string
  xmindOriginalText?: string
}
interface Summary extends Identity {
  range: [number, number] | null
  expand: boolean
  isActive: boolean
}
type Edge = Omit<Relationship, 'id'> & { edgeId: string; kind: '-->' }
interface Metadata {
  formatVersion: 1
  mapId: string
  edges: Edge[]
  xmindUnresolvedRelationships?: Relationship[]
}
interface NodeData extends Identity {
  xmindHref?: string
  xmindMarkers?: string[]
  hyperlink?: string
  note?: string
  tag?: string[]
  image?: string
  imageSize?: { width: number; height: number }
  generalization: Summary[]
  associativeLineTargets?: string[]
  associativeLineText?: Record<string, string>
  mmMeta?: Metadata
  freeNodeTrees?: Tree[]
}
interface Tree {
  data: NodeData
  children: Tree[]
}

async function loadImage(
  img: NonNullable<Topic['image']>,
  data: NodeData,
  files: Files
) {
  const match = /\.(jpe?g|png|gif|webp)$/i.exec(img.src)
  if (!match) return
  // 仅查找包内资源，绝不把外部路径交给浏览器加载。
  const path = img.src.replace(/^xap:/, '').replace(/^\/+/, '')
  const file = files[path] || files['/' + path]
  if (!file) throw new Error('XMind image attachment missing: ' + path)
  const type = match[1].toLowerCase().replace(/^jpg$/, 'jpeg')
  data.image = 'data:image/' + type + ';base64,' + (await file.async('base64'))
  const { width, height } = img
  if (width > 0 && height > 0) {
    data.imageSize = { width, height }
    return
  }
  const size = await getImageSize(data.image)
  if (!(size.width > 0 && size.height > 0)) {
    throw new Error('XMind image cannot be decoded: ' + path)
  }
  const scale =
    width > 0 ? width / size.width : height > 0 ? height / size.height : 1
  data.imageSize = { width: size.width * scale, height: size.height * scale }
}

function uniqueId(used: Set<string>, source = ''): string {
  // 旧版关联线以 UID 为对象键。保留原始 ID，但避免原型属性作为运行时键。
  let id = source
  if (!id.trim() || id in Object.prototype || used.has(id)) {
    do {
      id = createUid()
    } while (used.has(id))
  }
  used.add(id)
  return id
}

function identity(
  topic: Topic,
  used: Set<string>,
  useSourceId = true
): Identity {
  const original = topic.title
  const blank = !original.trim()
  return {
    uid: uniqueId(used, useSourceId ? topic.id : ''),
    richText: false,
    ...(topic.id && { xmindId: topic.id }),
    ...(blank && { xmindOriginalText: original }),
    text: blank ? (topic.image ? '图片主题' : '未命名主题') : original
  }
}

function addSummaries(
  topic: Topic,
  node: Tree,
  endpoints: Set<string>,
  used: Set<string>,
  visit: (topic: Topic) => Tree
) {
  const summaries = new Map(topic.summary.map(child => [child.id, child]))
  const visible = new Set<Topic>()
  for (const child of topic.summary) {
    // SMM 概要仅展示文字。内容分支追加到末尾，保持原附属主题的范围索引。
    if (
      child.note.trim() ||
      child.image ||
      child.href ||
      child.markers.length ||
      child.labels.length ||
      child.attached.length ||
      child.detached.length ||
      child.summary.length ||
      endpoints.has(child.id) ||
      !topic.summaries.some(item => item.topicId === child.id)
    ) {
      visible.add(child)
      node.children.push(visit(child))
    }
  }
  for (const { topicId, range } of topic.summaries) {
    const child = summaries.get(topicId)
    if (!child) continue
    const summary: Summary = {
      ...identity(child, used, !visible.has(child)),
      expand: true,
      isActive: false,
      range: null
    }
    const match = /^\(\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(range)
    const start = Number(match?.[1])
    const end = Number(match?.[2])
    if (start <= end && end < topic.attached.length) {
      if (start === end) {
        node.children[start].data.generalization.push(summary)
        continue
      }
      summary.range = [start, end]
    }
    node.data.generalization.push(summary)
  }
}

// 先建所有画布，再解析关系。优先在关系所在画布查找，跨画布只取唯一匹配。
type Index = Map<string, NodeData | null>
function register(index: Index, id: string, data: NodeData) {
  if (id) index.set(id, index.has(id) ? null : data)
}

function connect(sheets: Sheet[], indexes: Index[], global: Index): Metadata {
  const meta: Metadata = { formatVersion: 1, mapId: createUid(), edges: [] }
  const used = new Set<string>()
  sheets.forEach((sheet, i) => {
    const local = indexes[i]
    const find = (id: string) =>
      local.has(id) ? local.get(id) : global.get(id)
    for (const relation of sheet.relationships) {
      const from = find(relation.from)
      const to = find(relation.to)
      if (!from || !to) {
        // 悬空或歧义引用保留原值，不生成会使 SMM 无法打开的边。
        ;(meta.xmindUnresolvedRelationships ??= []).push(relation)
        continue
      }
      meta.edges.push({
        edgeId: uniqueId(used, relation.id),
        from: from.uid,
        to: to.uid,
        label: relation.label,
        kind: '-->'
      })
      // 平行边以 edges 为准，旧格式的每对端点只能保存一个标签。
      const targets = (from.associativeLineTargets ??= [])
      const labels = (from.associativeLineText ??= {})
      if (!targets.includes(to.uid)) {
        targets.push(to.uid)
        labels[to.uid] = relation.label
      }
    }
  })
  return meta
}

async function convert(sheets: Sheet[], files: Files) {
  if (!sheets.length) return null
  const used = new Set<string>()
  const global: Index = new Map()
  const indexes: Index[] = []
  const endpoints = new Set(
    sheets.flatMap(sheet =>
      sheet.relationships.flatMap(item => [item.from, item.to]).filter(Boolean)
    )
  )
  const images: Promise<void>[] = []
  const trees = sheets.map(sheet => {
    const local: Index = new Map()
    indexes.push(local)
    function visit(topic: Topic): Tree {
      const data: NodeData = { ...identity(topic, used), generalization: [] }
      register(local, topic.id, data)
      register(global, topic.id, data)
      if (topic.note.trim()) data.note = topic.note
      if (topic.labels.length) data.tag = topic.labels
      if (topic.markers.length) data.xmindMarkers = topic.markers
      if (topic.href) {
        data.xmindHref = topic.href
        if (/^https?:\/\//i.test(topic.href)) data.hyperlink = topic.href
      }
      if (topic.image) images.push(loadImage(topic.image, data, files))
      const children = [...topic.attached, ...topic.detached].map(visit)
      const node = { data, children }
      addSummaries(topic, node, endpoints, used, visit)
      return node
    }
    return visit(sheet.root)
  })
  await Promise.all(images)
  const [root, ...others] = trees
  if (others.length) root.data.freeNodeTrees = others
  root.data.mmMeta = connect(sheets, indexes, global)
  return root
}

export async function transformXmind(
  content: string,
  files: Files = {},
  select?: SelectSheet
) {
  const sheets: unknown = JSON.parse(content)
  if (!Array.isArray(sheets) || !sheets.length) return null
  if (sheets.length > 1 && typeof select === 'function') {
    const chosen = (await select(sheets)) || sheets[0]
    const index = Math.max(sheets.indexOf(chosen), 0)
    return convert(
      [chosen, ...sheets.filter((_, i) => i !== index)].map(jsonSheet),
      files
    )
  }
  return convert(sheets.map(jsonSheet), files)
}

export async function transformOldXmind(content: string, files: Files = {}) {
  return convert(xmlSheets(JSON.parse(content)), files)
}

export async function parseXmindFile(
  file: Parameters<typeof JSZip.loadAsync>[0],
  select?: SelectSheet
) {
  const { files } = await JSZip.loadAsync(file)
  const json = files['content.json']
  const xml = files['content.xml'] || files['/content.xml']
  if (json) {
    const root = await transformXmind(await json.async('string'), files, select)
    if (root) return root
  } else if (xml) {
    // XML 换行归一化须在实体解码前完成，保留相邻 span 间的空格。
    const source = await xml.async('string')
    const document = xmlConvert.xml2js(source.replace(/\r\n?/g, '\n'), {
      captureSpacesBetweenElements: true
    })
    const root = await convert(xmlSheets(document), files)
    if (root) return root
  }
  throw new Error('解析失败')
}
