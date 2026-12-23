import fs from 'node:fs'
import path from 'node:path'
import { validKey, wikiRelativePath } from './wiki-ref.ts'
import { validFile } from './map-uri.ts'

type Config = { maps?: Record<string, unknown>; wiki?: unknown }

export function config(dir: string): Config {
  const file = path.join(dir, '.run/local.json')
  if (!fs.existsSync(file)) return {}
  const conf = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  if (!conf || typeof conf !== 'object' || Array.isArray(conf))
    throw Error('本机配置无效')
  return conf
}

function registeredFile(file: unknown, wiki: unknown): string {
  if (
    typeof file === 'string' &&
    path.isAbsolute(file) &&
    file.endsWith('.smm')
  )
    return file
  const ref = file as { repo?: unknown; path?: unknown }
  if (
    !validKey(ref?.repo) ||
    !wikiRelativePath(ref.path) ||
    !ref.path.endsWith('.smm') ||
    !Array.isArray(wiki)
  )
    throw Error('本机样图配置无效')
  const sources = wiki.filter(
    s => s?.repo === ref.repo && s.version === undefined
  )
  const root = sources[0]?.root
  if (
    sources.length !== 1 ||
    typeof root !== 'string' ||
    !path.isAbsolute(root)
  )
    throw Error('请指定唯一的 Wiki 根目录')
  const filename = path.resolve(fs.realpathSync.native(root), ref.path)
  if (fs.existsSync(filename) && fs.realpathSync.native(filename) !== filename)
    throw Error('导图路径大小写不符或包含重定向')
  return filename
}

// Only explicitly mapped aliases and direct candidate files are public.
// A missing configured file must never silently select an old sample.
export function mapFiles(dir: string) {
  const folder = path.join(dir, '.run/maps')
  const result = new Map<string, string>()
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.smm'))
      result.set(entry.name, path.join(folder, entry.name))
  }
  const { maps, wiki } = config(dir)
  for (const [name, file] of Object.entries(maps ?? {})) {
    if (!validFile(name)) throw Error('本机样图配置无效')
    result.set(name, registeredFile(file, wiki))
  }
  return result
}
