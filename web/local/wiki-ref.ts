// Only the logical address belongs in a shared SMM. Keep unknown fields on
// existing objects, but never send them with a lookup or use them as URLs.
export type WikiRef = {
  repo: string
  path: string
  heading: string
  version?: string
}
export type Chapter = WikiRef & { line: number; duplicate: boolean }
export type Catalog = { chapters: Chapter[]; problems: string[] }

export function validKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[\p{L}\p{N}_][\p{L}\p{N}_.+-]{0,99}$/u.test(value)
  )
}

export function wikiPath(name: unknown): name is string {
  return wikiRelativePath(name) && /\.md$/i.test(name)
}

export function wikiRelativePath(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name.length <= 1024 &&
    name
      .split('/')
      .every(
        part =>
          part &&
          !part.startsWith('.') &&
          !/[. ]$|[\\:*?"<>|#\x00-\x1f]/.test(part) &&
          !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)
      )
  )
}

export function readRef(raw: unknown): WikiRef {
  const { repo, path, heading, version } = (raw ?? {}) as Partial<WikiRef>
  if (
    !validKey(repo) ||
    !wikiPath(path) ||
    typeof heading !== 'string' ||
    !heading.trim() ||
    heading.length > 1000 ||
    /[\x00-\x1f]/.test(heading) ||
    (version !== undefined && !validKey(version))
  )
    throw new Error('Wiki 引用格式无效，请检查仓库、相对路径、完整标题和版本')
  return { repo, path, heading, ...(version ? { version } : {}) }
}

export function sameRef(a: WikiRef, b: WikiRef) {
  return (
    a.repo === b.repo &&
    a.version === b.version &&
    a.path === b.path &&
    a.heading === b.heading
  )
}

export function address(ref: Omit<WikiRef, 'heading'>) {
  return ref.repo + (ref.version ? '@' + ref.version : '') + ' / ' + ref.path
}

export function locator(ref: WikiRef) {
  const link = '[[' + ref.path + '#' + ref.heading + ']]'
  return ref.version ? ref.repo + '@' + ref.version + ' ' + link : link
}

export function obsidianUri(vault: string, ref: WikiRef) {
  return (
    'obsidian://open?vault=' +
    encodeURIComponent(vault) +
    '&file=' +
    encodeURIComponent(ref.path + '#' + ref.heading) +
    '&paneType=tab'
  )
}
