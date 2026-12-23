export type MapLink = { file: string; mapId?: string; ids: string[] }

function valid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    !!value.trim() &&
    !/[\x00-\x1f\x7f]/.test(value)
  )
}

export function validFile(name: string) {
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

export function mapQuery(target: MapLink) {
  if (!valid(target.mapId)) throw Error('导图缺少稳定 ID，请先保存并重新打开')
  if (!validFile(target.file) || !target.ids.every(valid))
    throw Error('导图链接无效')
  const query = new URLSearchParams({ map: target.file, mapId: target.mapId })
  for (const uid of new Set(target.ids)) query.append('uid', uid)
  return '?' + query
}

export function wikiURI(target: MapLink) {
  return 'wiki-smm://open' + mapQuery(target)
}

// Only the local setting can specify the deployment. Never accept a destination
// URL, program, arbitrary query parameter or file path from a Markdown link.
export function wikiTarget(href: string) {
  if (!/^wiki-smm:\/\/open\/?\?[^#\s\\"]+$/i.test(href))
    throw Error('无效的 Wiki 导图链接')
  const url = new URL(href)
  if (
    !validFile(url.searchParams.get('map') ?? '') ||
    !url.searchParams.has('mapId') ||
    [...url.searchParams.keys()].some(k => !['map', 'mapId', 'uid'].includes(k))
  )
    throw Error('无效的 Wiki 导图参数')
  return parseLink(url)
}

export function serviceBase(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^https?:\/\/[^/?#\s\\]+(\/[^?#\s\\]*)?$/i.test(value)
  )
    throw Error('请配置 HTTP 或 HTTPS 服务根地址')
  const url = new URL(value)
  if (url.username || url.password) throw Error('地址中不能包含凭据')
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url
}

export function resolveWikiURI(href: string, base: unknown) {
  const url = serviceBase(base)
  url.search = mapQuery(wikiTarget(href))
  return url.href
}
