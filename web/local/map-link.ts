import type { MapNode, NodeIndex } from './layout.ts'
import { prepare } from './model.mjs'

export type MapLink = { file: string; mapId?: string; ids: string[] }

function valid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    !!value.trim() &&
    !/[\x00-\x1f\x7f]/.test(value)
  )
}

function validFile(name: string) {
  return valid(name) && !/[/\\:]/.test(name) && name.endsWith('.smm')
}

// Keep the two old entry points. An explicit but invalid destination must
// never fall back to a different diagram.
export function parseLink(url: URL): MapLink {
  const query = url.searchParams
  const map = query.get('map')
  const mapId = query.get('mapId')
  const ids = [...new Set(query.getAll('uid'))]
  const file =
    map === null || map === 'system'
      ? '01-system.smm'
      : map === 'route'
      ? '02-route.smm'
      : map
  if (
    query.getAll('map').length > 1 ||
    query.getAll('mapId').length > 1 ||
    !validFile(file) ||
    (mapId !== null && (!valid(mapId) || map === null)) ||
    (ids.length && !mapId) ||
    !ids.every(valid)
  )
    throw Error('导图链接无效，请重新从节点详情复制 Wiki 链接')
  return { file, mapId: mapId ?? undefined, ids }
}

export function linkURL(origin: string, target: MapLink) {
  if (!valid(target.mapId)) throw Error('导图缺少稳定 ID，请先保存并重新打开')
  const url = new URL('/', origin)
  url.searchParams.set('map', target.file)
  url.searchParams.set('mapId', target.mapId)
  for (const uid of new Set(target.ids)) url.searchParams.append('uid', uid)
  parseLink(url)
  return url.href
}

export function markdownLink(origin: string, target: MapLink, title: string) {
  const caption = title
    .replace(/\s+/g, ' ')
    .replace(/[\\\[\]<>*_~\x60]/g, '\\$&')
  return '[' + caption + '](' + linkURL(origin, target) + ')'
}

// Only revive links created for the loopback map reader, never an arbitrary
// URL found in a note. Use the current instance when reading a preview link.
export function readerLink(href: string) {
  try {
    const url = new URL(href)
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
    if (target.mapId)
      return linkURL(url.origin, target).slice(url.origin.length)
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

// A local picker does not expose its absolute path. Compare against the
// registered copy before advertising a URL, without uploading the local file.
export async function checkPublished(file: string, doc: unknown) {
  const list = await fetch('/maps')
  if (!list.ok) throw Error('无法读取本机导图清单')
  const names: unknown = await list.json()
  if (!Array.isArray(names) || !names.includes(file) || !validFile(file))
    throw Error('此文件未登记。请在 .run/local.json 的 maps 中配置文件名与路径')
  const response = await fetch('/maps/' + encodeURIComponent(file))
  if (!response.ok) throw Error('登记的导图不可用，请检查文件位置')
  const published = prepare(await response.json())
  if (
    published.upgrade ||
    JSON.stringify(published.doc) !== JSON.stringify(doc)
  )
    throw Error('与本机登记的同名导图不一致，请重新打开已登记的版本')
}
