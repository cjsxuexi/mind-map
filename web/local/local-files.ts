import fs from 'node:fs'
import path from 'node:path'

type Config = { maps?: Record<string, string>; wiki?: unknown }

export function config(dir: string): Config {
  const file = path.join(dir, '.run/local.json')
  if (!fs.existsSync(file)) return {}
  const conf = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  if (!conf || typeof conf !== 'object' || Array.isArray(conf))
    throw Error('本机配置无效')
  return conf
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
  for (const [name, file] of Object.entries(config(dir).maps ?? {})) {
    if (
      !/^[^/\\:]+\.smm$/.test(name) ||
      typeof file !== 'string' ||
      !path.isAbsolute(file) ||
      !file.endsWith('.smm')
    )
      throw Error('本机样图配置无效')
    result.set(name, file)
  }
  return result
}
