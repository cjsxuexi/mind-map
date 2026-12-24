import fs from 'node:fs'
import path from 'node:path'
import { validKey, wikiPath } from './wiki-ref.ts'
import type { WikiRef } from './wiki-ref.ts'

export type WikiSource = {
  repo: string
  version?: string
  root: string
  files: string[]
  vault?: string
}

export type LookupCode =
  | 'config'
  | 'unauthorized'
  | 'missing'
  | 'ambiguous'
  | 'invalid'

export class LookupError extends Error {
  readonly code: LookupCode

  constructor(message: string, code: LookupCode = 'invalid') {
    super(message)
    this.code = code
    this.name = 'LookupError'
  }
}

export function issue(error: unknown) {
  return error instanceof LookupError
    ? error.message
    : '读取失败，请检查本机配置和文件权限'
}

export function sources(input: unknown): WikiSource[] {
  if (!Array.isArray(input) || !input.length)
    throw new LookupError('未配置本机 Wiki，可复制章节定位信息', 'config')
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
      throw new LookupError('本机 Wiki 配置无效', 'config')
    const key = source.repo + '@' + (source.version ?? '')
    if (keys.has(key))
      throw new LookupError('同一仓库版本配置了多个根目录', 'config')
    keys.add(key)
  }
  return input as WikiSource[]
}

export function findSource(all: WikiSource[], ref: WikiRef) {
  const source = all.find(s => s.repo === ref.repo && s.version === ref.version)
  if (!source)
    throw new LookupError('未配置此仓库或指定版本，已停止读取', 'unauthorized')
  return source
}

export function load(source: WikiSource, file: string) {
  if (!source.files.includes(file))
    throw new LookupError('文件未授权，请检查本机 Wiki 文件清单', 'unauthorized')
  try {
    const root = fs.realpathSync.native(source.root)
    const target = path.resolve(root, file)
    const actual = fs.realpathSync.native(target)
    if (actual !== target || !fs.statSync(actual).isFile())
      throw new LookupError(
        '路径大小写不符或包含重定向，已停止读取',
        'unauthorized'
      )
    return fs
      .readFileSync(actual, 'utf8')
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n')
  } catch (error) {
    if (error instanceof LookupError) throw error
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR')
      throw new LookupError(
        '文件不存在或已改名，请检查 Wiki 根目录是否在线',
        'missing'
      )
    throw new LookupError(
      '无法读取文件，请检查访问权限或离线状态',
      'unauthorized'
    )
  }
}
