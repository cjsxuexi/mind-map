import type { MapNode, NodeIndex } from './layout.ts'
import { prepare } from './model.mjs'
import {
  mapQuery,
  parseLink,
  validFile,
  wikiTarget,
  wikiURI
} from './map-uri.ts'
import type { MapLink } from './map-uri.ts'

export function markdownLink(target: MapLink, title: string) {
  const caption = title
    .replace(/\s+/g, ' ')
    .replace(/[\\\[\]<>*_~\x60]/g, '\\$&')
  return '[' + caption + '](' + wikiURI(target) + ')'
}

// Resolve on the current page, including when mounted under a path prefix.
// Old loopback links still work, but their old host and port are discarded.
export function readerLink(href: string) {
  try {
    const url = new URL(href)
    if (url.protocol === 'wiki-smm:') {
      return mapQuery(wikiTarget(href))
    }
    if (
      url.protocol !== 'http:' ||
      !['localhost', '127.0.0.1'].includes(url.hostname) ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.hash ||
      [...url.searchParams.keys()].some(
        key => !['map', 'mapId', 'uid'].includes(key)
      )
    )
      return
    const target = parseLink(url)
    if (target.mapId) return mapQuery(target)
  } catch {
    return
  }
}

export function isTarget(row: { node: MapNode }, graph: boolean) {
  return !graph || !['overview', 'group'].includes(row.node.data.role ?? '')
}

export function resolveTargets(
  target: MapLink,
  actualId: unknown,
  idx: NodeIndex,
  graph: boolean
) {
  if (target.mapId !== undefined && target.mapId !== actualId)
    throw Error('导图 ID 不一致，文件可能已被替换。请检查 Wiki 链接')
  const expanded = new Set<string>()
  for (const uid of target.ids) {
    let row = idx.get(uid)
    if (!row || !isTarget(row, graph))
      throw Error('目标节点不存在或无法显示，已停止定位 · ' + uid)
    while (row?.parent) {
      const parent = row.parent.data.uid
      expanded.add(parent)
      row = idx.get(parent)
    }
  }
  return expanded
}

export function clearLink(file?: string) {
  const url = new URL(location.href)
  for (const key of ['map', 'mapId', 'uid']) url.searchParams.delete(key)
  if (file) url.searchParams.set('map', file)
  window.history.replaceState(null, '', url)
}

export async function publishedNames(): Promise<string[]> {
  const list = await fetch('./maps')
  if (!list.ok) throw Error('无法读取本机导图清单')
  const names: unknown = await list.json()
  if (!Array.isArray(names) || !names.every(validFile))
    throw Error('导图清单格式无效')
  return names
}

export async function publishedMap(file: string) {
  return prepare(await publishedRaw(file))
}

export async function publishedRaw(file: string) {
  if (!validFile(file)) throw Error('导图文件名无效')
  const response = await fetch('./maps/' + encodeURIComponent(file))
  if (!response.ok) throw Error('登记的导图不可用，请检查文件位置')
  return response.json()
}

// A local picker does not expose its absolute path. Compare against the
// registered copy before advertising a URL, without uploading the local file.
export async function checkPublished(file: string, doc: unknown) {
  if (!(await publishedNames()).includes(file))
    throw Error('此文件未登记。请在 .run/local.json 的 maps 中配置文件名与路径')
  const published = await publishedMap(file)
  if (
    published.upgrade ||
    JSON.stringify(published.doc) !== JSON.stringify(doc)
  )
    throw Error('与本机登记的同名导图不一致，请重新打开已登记的版本')
}
