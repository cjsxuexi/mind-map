import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const allowedRef = /^[A-Za-z0-9._~^/-]{1,160}$/

function repoFor(file: string) {
  const directory = fs.realpathSync.native(path.dirname(file))
  return execFileSync('git', ['-C', directory, 'rev-parse', '--show-toplevel'], {
    encoding: 'utf8',
    windowsHide: true
  }).trim()
}

function gitPath(file: string) {
  if (!path.isAbsolute(file) || !file.endsWith('.smm'))
    throw Error('Git 导图路径无效')
  const absolute = fs.realpathSync.native(file)
  const root = fs.realpathSync.native(repoFor(absolute))
  const relative = path.relative(root, absolute).replaceAll(path.sep, '/')
  if (!relative || relative.startsWith('../') || relative.includes('/../'))
    throw Error('导图必须位于 Git 仓库内')
  return { root, relative }
}

export function gitRefs(file: string) {
  const { root, relative } = gitPath(file)
  const output = execFileSync(
    'git',
    ['-C', root, 'log', '-2', '--format=%H', '--', relative],
    { encoding: 'utf8', windowsHide: true }
  )
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
  return { current: output[0] ?? null, last: output[1] ?? null }
}

export function readGitMap(file: string, ref: string) {
  const { root, relative } = gitPath(file)
  if (!allowedRef.test(ref) || ref.startsWith('-') || ref.includes('..'))
    throw Error('Git 版本标识无效')
  const spec = ref + ':' + relative
  try {
    return execFileSync(
      'git',
      ['-C', root, 'show', '--format=', '--no-ext-diff', '--no-textconv', spec],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true }
    )
  } catch {
    throw Error('找不到指定 Git 版本中的导图 · ' + ref)
  }
}
