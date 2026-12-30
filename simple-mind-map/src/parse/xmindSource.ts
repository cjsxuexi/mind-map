import type { Element } from 'xml-js'

export interface Relationship {
  id: string
  from: string
  to: string
  label: string
}

export interface Topic {
  id: string
  title: string
  href: string
  markers: string[]
  labels: string[]
  note: string
  image?: { src: string; width: number; height: number }
  attached: Topic[]
  detached: Topic[]
  summary: Topic[]
  summaries: { topicId: string; range: string }[]
}

export interface Sheet {
  root: Topic
  relationships: Relationship[]
}

type RecordValue = Record<string, unknown>

function record(value: unknown): RecordValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('XMind 数据格式错误，预期为对象')
  }
  return value as RecordValue
}

function list(value: unknown): unknown[] {
  if (value == null) return []
  if (!Array.isArray(value)) throw new Error('XMind 数据格式错误，预期为数组')
  return value
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')
const image = (src: unknown, width: unknown, height: unknown) =>
  text(src)
    ? { src: text(src), width: Number(width), height: Number(height) }
    : undefined

function jsonTopic(input: unknown): Topic {
  const node = record(input)
  const children = record(node.children ?? {})
  const notes = record(node.notes ?? {})
  const img = record(node.image ?? {})
  return {
    id: text(node.id),
    title: text(node.title),
    href: text(node.href),
    markers: list(node.markers)
      .map(marker =>
        typeof marker === 'string' ? marker : text(record(marker).markerId)
      )
      .filter(Boolean),
    labels: list(node.labels).map(text).filter(Boolean),
    note:
      text(record(notes.realHTML ?? {}).content) ||
      text(record(notes.plain ?? {}).content),
    image: image(img.src, img.width, img.height),
    attached: list(children.attached).map(jsonTopic),
    detached: list(children.detached).map(jsonTopic),
    summary: list(children.summary).map(jsonTopic),
    summaries: list(node.summaries).map(raw => {
      const item = record(raw)
      return { topicId: text(item.topicId), range: text(item.range) }
    })
  }
}

export function jsonSheet(input: unknown): Sheet {
  const sheet = record(input)
  return {
    root: jsonTopic(sheet.rootTopic),
    relationships: list(sheet.relationships).map(raw => {
      const item = record(raw)
      return {
        id: text(item.id),
        from: text(item.end1Id ?? item.end1),
        to: text(item.end2Id ?? item.end2),
        label: text(item.title)
      }
    })
  }
}

const all = (el: Element | undefined, name: string) =>
  el?.elements?.filter(child => child.name === name) ?? []
const first = (el: Element, name: string) =>
  el.elements?.find(child => child.name === name)
const attr = (el: Element, key: string) => text(el.attributes?.[key])

// plain 和 html 是同一条备注的两种表示。保留段落、空行和行内元素之间的空格。
function xmlText(el?: Element): string {
  if (!el) return ''
  if (el.text !== undefined) return String(el.text)
  if (el.cdata !== undefined) return el.cdata
  if (el.name === 'xhtml:br' || el.name === 'br') return '\n'
  const lines: string[] = []
  let inline = ''
  for (const child of el.elements ?? []) {
    if (/^(?:xhtml:)?(?:p|div|li)$/.test(child.name ?? '')) {
      if (inline.trim()) lines.push(inline)
      lines.push(xmlText(child))
      inline = ''
    } else {
      inline += xmlText(child)
    }
  }
  if (!lines.length) return inline
  if (inline.trim()) lines.push(inline)
  return lines.join('\n')
}

function xmlTopic(el: Element): Topic {
  const groups = all(first(el, 'children'), 'topics')
  const children = (type: string) =>
    groups
      .filter(group => attr(group, 'type') === type)
      .flatMap(group => all(group, 'topic').map(xmlTopic))
  const img = first(el, 'xhtml:img')?.attributes
  const notes = first(el, 'notes')
  const plain = notes && xmlText(first(notes, 'plain'))
  return {
    id: attr(el, 'id'),
    title: xmlText(first(el, 'title')),
    href: attr(el, 'xlink:href'),
    markers: all(first(el, 'marker-refs'), 'marker-ref')
      .map(ref => attr(ref, 'marker-id'))
      .filter(Boolean),
    labels: all(first(el, 'labels'), 'label').map(xmlText).filter(Boolean),
    note: plain?.trim() ? plain : notes ? xmlText(first(notes, 'html')) : '',
    image: img && image(img['xhtml:src'], img['svg:width'], img['svg:height']),
    attached: children('attached'),
    detached: children('detached'),
    summary: children('summary'),
    summaries: all(first(el, 'summaries'), 'summary').map(item => ({
      topicId: attr(item, 'topic-id'),
      range: attr(item, 'range')
    }))
  }
}

export function xmlSheets(input: unknown): Sheet[] {
  const document = record(input) as Element
  if (!Array.isArray(document.elements)) return []
  const content = first(document, 'xmap-content') ?? document
  const sheets = all(content, 'sheet')
  // 兼容直接传入只含根主题的旧版转换结果。
  if (!sheets.length && first(content, 'topic')) sheets.push(content)
  return sheets.map(sheet => {
    const root = first(sheet, 'topic')
    if (!root) throw new Error('XMind 画布缺少根主题')
    return {
      root: xmlTopic(root),
      relationships: all(first(sheet, 'relationships'), 'relationship').map(
        item => ({
          id: attr(item, 'id'),
          from: attr(item, 'end1'),
          to: attr(item, 'end2'),
          label: xmlText(first(item, 'title'))
        })
      )
    }
  })
}
