import type { DiffChange } from './diff.ts'

export type DiffNodeName = (uid: string) => string

export function readableDiffNode(uid: string | undefined, name: DiffNodeName) {
  return uid ? name(uid) || uid : ''
}

export function readableDiffValue(value: string | undefined, name: DiffNodeName) {
  if (!value || value === '（无）') return value || ''
  const match = /^(.*?) → (.*?)( · .*)?$/.exec(value)
  if (!match) return value
  return (
    readableDiffNode(match[1], name) + ' → ' +
    readableDiffNode(match[2], name) + (match[3] || '')
  )
}

export function readableDiffCode(change: DiffChange, name: DiffNodeName) {
  if (change.from && change.to)
    return readableDiffNode(change.from, name) + ' → ' + readableDiffNode(change.to, name)
  return readableDiffNode(change.uid, name) || '关系变化'
}

export function diffEdgeMatches(
  change: Pick<DiffChange, 'from' | 'to'>,
  from: string,
  to: string
) {
  return !!change.from && !!change.to &&
    ((change.from === from && change.to === to) ||
      (change.from === to && change.to === from))
}
