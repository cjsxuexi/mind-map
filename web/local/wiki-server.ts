import fs from 'node:fs'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import MarkdownIt from 'markdown-it'
import { config } from './local-files.ts'
import { readerLink } from './map-link.ts'
import {
  readRef,
  validKey,
  wikiPath,
  obsidianUri,
  address
} from './wiki-ref.ts'
import type { Catalog, WikiRef } from './wiki-ref.ts'

type Source = {
  repo: string
  version?: string
  root: string
  files: string[]
  vault?: string
}
class LookupError extends Error {}
const issue = (e: unknown) =>
  e instanceof LookupError ? e.message : '读取失败，请检查本机配置和文件权限'

function sources(input: unknown): Source[] {
  if (!Array.isArray(input) || !input.length)
    throw new LookupError('未配置本机 Wiki，可复制章节定位信息')
  const keys = new Set<string>()
  for (const source of input) {
    if (
      !source ||
      !validKey(source.repo) ||
      (source.version !== undefined && !validKey(source.version)) ||
      typeof source.root !== 'string' ||
      !path.isAbsolute(source.root) ||
      !Array.isArray(source.files) ||
      !source.files.every(wikiPath) ||
      (source.vault !== undefined && typeof source.vault !== 'string')
    )
      throw new LookupError('本机 Wiki 配置无效')
    const key = source.repo + '@' + (source.version ?? '')
    if (keys.has(key)) throw new LookupError('同一仓库版本配置了多个根目录')
    keys.add(key)
  }
  return input
}

function load(source: Source, file: string) {
  if (!source.files.includes(file))
    throw new LookupError('文件未授权，请检查本机 Wiki 文件清单')
  try {
    const root = fs.realpathSync.native(source.root)
    const target = path.resolve(root, file)
    const actual = fs.realpathSync.native(target)
    if (actual !== target || !fs.statSync(actual).isFile())
      throw new LookupError('路径大小写不符或包含重定向，已停止读取')
    return fs
      .readFileSync(actual, 'utf8')
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n')
  } catch (error) {
    if (error instanceof LookupError) throw error
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR')
      throw new LookupError('文件不存在或已改名，请检查 Wiki 根目录是否在线')
    throw new LookupError('无法读取文件，请检查访问权限或离线状态')
  }
}

// Use block tokens for exact source lines, including setext headings. HTML
// blocks and fenced examples do not count. Never render from this parser.
const parser = new MarkdownIt({ html: true })
const reader = new MarkdownIt({ html: false })
reader.renderer.rules.link_open = (tokens, i) => {
  const href = tokens[i].attrGet('href') || ''
  return readerLink(href)
    ? '<a href="' + reader.utils.escapeHtml(href) + '">'
    : '<a>'
}
reader.renderer.rules.link_close = () => '</a>'
reader.renderer.rules.image = () => '〔图片〕'

export function headings(text: string) {
  const lines = text.split('\n')
  if (lines[0]?.trimEnd() === '---') {
    const end = lines.findIndex(
      (line, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(line)
    )
    if (end > 0) lines.fill('', 0, end + 1)
  }
  const tokens = parser.parse(lines.join('\n'), {})
  return tokens.flatMap((token, i) => {
    if (token.type !== 'heading_open' || token.level !== 0 || !token.map)
      return []
    const heading = tokens[i + 1].content.trim()
    if (!heading || /[\r\n]/.test(heading)) return []
    return [
      { heading, line: token.map[0] + 1, level: Number(token.tag.slice(1)) }
    ]
  })
}

function catalog(all: Source[]): Catalog {
  const result: Catalog = { chapters: [], problems: [] }
  for (const source of all) {
    const { repo, version } = source
    for (const path of new Set(source.files)) {
      try {
        const rows = headings(load(source, path))
        const seen = new Set<string>(),
          duplicates = new Set<string>()
        for (const row of rows) {
          if (seen.has(row.heading)) duplicates.add(row.heading)
          seen.add(row.heading)
        }
        for (const { heading, line } of rows)
          result.chapters.push({
            repo,
            version,
            path,
            heading,
            line,
            duplicate: duplicates.has(heading)
          })
      } catch (error) {
        result.problems.push(
          address({ repo, version, path }) + ' · ' + issue(error)
        )
      }
    }
  }
  return result
}

function lookup(all: Source[], ref: WikiRef, action: string) {
  const source = all.find(s => s.repo === ref.repo && s.version === ref.version)
  if (!source) throw new LookupError('未配置此仓库或指定版本，已停止跳转')
  const text = load(source, ref.path)
  const rows = headings(text)
  const matches = rows.filter(row => row.heading === ref.heading)
  if (!matches.length)
    throw new LookupError('章节不存在或已改名，请重新选择完整标题')
  if (matches.length !== 1)
    throw new LookupError('文件中有重复标题，无法唯一定位章节')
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

export function wikiRequest(settings: unknown, input: unknown) {
  const all = sources(settings)
  const { action, ref } = (input ?? {}) as { action?: string; ref?: unknown }
  if (action === 'index') return catalog(all)
  if (action !== 'check' && action !== 'obsidian' && action !== 'read')
    throw new LookupError('无效的章节操作')
  let target: WikiRef
  try {
    target = readRef(ref)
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
      if (size > 16384) throw new LookupError('章节请求过长')
      parts.push(chunk)
    }
    const input = JSON.parse(Buffer.concat(parts).toString('utf8'))
    res.end(JSON.stringify(wikiRequest(config(dir).wiki, input)))
  } catch (error) {
    res.writeHead(400).end(JSON.stringify({ error: issue(error) }))
  }
}
