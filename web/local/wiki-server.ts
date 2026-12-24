import type { IncomingMessage, ServerResponse } from 'node:http'
import MarkdownIt from 'markdown-it'
import { config } from './local-files.ts'
import { readerLink } from './map-link.ts'
import { readRef, obsidianUri, address } from './wiki-ref.ts'
import type { Catalog, WikiRef } from './wiki-ref.ts'
import { headings } from './wiki-markdown.ts'
import { LookupError, issue, load, sources } from './wiki-source.ts'
import { impactWiki, reviewWiki, snapshotWiki } from './wiki-impact.ts'

const reader = new MarkdownIt({ html: false })
reader.renderer.rules.link_open = (tokens, i) => {
  const href = tokens[i].attrGet('href') || ''
  return readerLink(href)
    ? '<a href="' + reader.utils.escapeHtml(href) + '">'
    : '<a>'
}
reader.renderer.rules.link_close = () => '</a>'
reader.renderer.rules.image = () => '〔图片〕'

export { headings } from './wiki-markdown.ts'

function catalog(all: ReturnType<typeof sources>): Catalog {
  const result: Catalog = { chapters: [], problems: [] }
  for (const source of all) {
    const { repo, version } = source
    for (const file of new Set(source.files)) {
      try {
        const rows = headings(load(source, file))
        const seen = new Set<string>()
        const duplicates = new Set<string>()
        for (const row of rows) {
          if (seen.has(row.heading)) duplicates.add(row.heading)
          seen.add(row.heading)
        }
        for (const { heading, line } of rows)
          result.chapters.push({
            repo,
            version,
            path: file,
            heading,
            line,
            duplicate: duplicates.has(heading)
          })
      } catch (error) {
        result.problems.push(
          address({ repo, version, path: file }) + ' · ' + issue(error)
        )
      }
    }
  }
  return result
}

function lookup(all: ReturnType<typeof sources>, ref: WikiRef, action: string) {
  const source = all.find(s => s.repo === ref.repo && s.version === ref.version)
  if (!source)
    throw new LookupError('未配置此仓库或指定版本，已停止读取', 'unauthorized')
  const text = load(source, ref.path)
  const rows = headings(text)
  const matches = rows.filter(row => row.heading === ref.heading)
  if (!matches.length)
    throw new LookupError('章节不存在或已改名，请重新选择完整标题', 'missing')
  if (matches.length !== 1)
    throw new LookupError('文件中有重复标题，无法唯一定位章节', 'ambiguous')
  const [row] = matches
  if (action === 'check') return { line: row.line }
  if (action === 'obsidian') {
    if (!source.vault)
      throw new LookupError('未配置 Obsidian 库，可用网页阅读或复制定位信息')
    if (
      /[#|[\]]/.test(ref.heading) ||
      ref.heading.startsWith('^') ||
      rows.some(
        other =>
          other !== row &&
          other.heading.toLowerCase() === ref.heading.toLowerCase()
      )
    )
      throw new LookupError('Obsidian 无法唯一定位该标题，请用网页阅读')
    return { uri: obsidianUri(source.vault, ref) }
  }
  const next = rows.find(
    other => other.line > row.line && other.level <= row.level
  )
  const section = text
    .split('\n')
    .slice(row.line - 1, next ? next.line - 1 : undefined)
  return { line: row.line, html: reader.render(section.join('\n')) }
}

export function wikiRequest(settings: unknown, input: unknown, dir?: string) {
  const all = sources(settings)
  const value = (input ?? {}) as {
    action?: string
    ref?: unknown
    bindings?: unknown
  }
  const action = value.action
  if (action === 'index') return catalog(all)
  if (action === 'snapshot' || action === 'impact') {
    if (!dir) throw new LookupError('缺少本机快照目录', 'config')
    const file = dir + '/.run/wiki-snapshots.json'
    return action === 'snapshot'
      ? snapshotWiki(all, value.bindings, file)
      : impactWiki(all, value.bindings, file)
  }
  if (action === 'review') {
    if (!dir) throw new LookupError('缺少本机快照目录', 'config')
    return reviewWiki(dir + '/.run/wiki-snapshots.json', input)
  }
  if (action !== 'check' && action !== 'obsidian' && action !== 'read')
    throw new LookupError('无效的章节操作')
  let target: WikiRef
  try {
    target = readRef(value.ref)
  } catch {
    throw new LookupError('Wiki 引用格式无效')
  }
  return lookup(all, target, action)
}

export async function serveWiki(
  dir: string,
  req: IncomingMessage,
  res: ServerResponse
) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  if (
    req.method !== 'POST' ||
    req.headers.origin !== 'http://' + req.headers.host ||
    req.headers['content-type'] !== 'application/json' ||
    req.headers['x-mind-map'] !== 'wiki'
  ) {
    res.writeHead(403).end()
    return
  }
  try {
    const parts: Buffer[] = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 1024 * 1024) throw new LookupError('章节请求过长')
      parts.push(chunk)
    }
    const input = JSON.parse(Buffer.concat(parts).toString('utf8'))
    res.end(JSON.stringify(wikiRequest(config(dir).wiki, input, dir)))
  } catch (error) {
    res.writeHead(400).end(JSON.stringify({ error: issue(error) }))
  }
}
