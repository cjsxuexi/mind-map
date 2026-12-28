export type RecallKind = 'question' | 'article'

export type RecallRecord = {
  mapId: string
  uid: string
  kind: RecallKind
  createdAt: string
  dueAt: string
  attempts: number
  failures: number
  successes: number
  mistakes: string[]
  variants: string[]
}

export type RecallAnswer = 'correct' | 'missed'

export const RECALL_STORAGE_KEY = 'mind-map-recall-v1'
export const REVIEW_INTERVALS = [1, 3, 7, 14, 30] as const
const HEADERS = [
  'mapId',
  'uid',
  'kind',
  'createdAt',
  'dueAt',
  'attempts',
  'failures',
  'successes',
  'mistakes',
  'variants'
] as const

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

const text = (value: unknown) => (typeof value === 'string' ? value : '')

function validKind(value: unknown): value is RecallKind {
  return value === 'question' || value === 'article'
}

function validDate(value: unknown, fallback: string) {
  const candidate = text(value)
  return candidate && !Number.isNaN(Date.parse(candidate)) ? candidate : fallback
}

function stringList(value: unknown) {
  if (!Array.isArray(value)) return []
  return value.filter(item => typeof item === 'string')
}

function nonNegativeInt(value: unknown) {
  return Number.isInteger(value) && (value as number) >= 0 ? (value as number) : 0
}

export function normalizeRecord(value: unknown, now = new Date()): RecallRecord | null {
  if (!value || typeof value !== 'object') return null
  const input = value as Partial<RecallRecord>
  const mapId = text(input.mapId).trim()
  const uid = text(input.uid).trim()
  if (!mapId || !uid || !validKind(input.kind)) return null
  const iso = now.toISOString()
  return {
    mapId,
    uid,
    kind: input.kind,
    createdAt: validDate(input.createdAt, iso),
    dueAt: validDate(input.dueAt, iso),
    attempts: nonNegativeInt(input.attempts),
    failures: nonNegativeInt(input.failures),
    successes: nonNegativeInt(input.successes),
    mistakes: stringList(input.mistakes),
    variants: stringList(input.variants)
  }
}

export function recordKey(record: Pick<RecallRecord, 'mapId' | 'uid'>) {
  return `${record.mapId}\u0000${record.uid}`
}

export function loadRecords(storage: StorageLike, now = new Date()) {
  let parsed: unknown
  try {
    parsed = JSON.parse(storage.getItem(RECALL_STORAGE_KEY) || '[]')
  } catch {
    parsed = []
  }
  const values = Array.isArray(parsed) ? parsed : []
  const result: RecallRecord[] = []
  const seen = new Set<string>()
  for (const value of values) {
    const record = normalizeRecord(value, now)
    if (record && !seen.has(recordKey(record))) {
      seen.add(recordKey(record))
      result.push(record)
    }
  }
  return result
}

export function saveRecords(storage: StorageLike, records: readonly RecallRecord[]) {
  const normalized = records
    .map(record => normalizeRecord(record))
    .filter((record): record is RecallRecord => !!record)
  storage.setItem(RECALL_STORAGE_KEY, JSON.stringify(normalized))
  return normalized
}

export function createRecord(
  mapId: string,
  uid: string,
  kind: RecallKind,
  now = new Date()
): RecallRecord {
  const iso = now.toISOString()
  return {
    mapId,
    uid,
    kind,
    createdAt: iso,
    dueAt: iso,
    attempts: 0,
    failures: 0,
    successes: 0,
    mistakes: [],
    variants: []
  }
}

export function upsertRecord(records: readonly RecallRecord[], next: RecallRecord) {
  const result = records.filter(record => recordKey(record) !== recordKey(next))
  result.push(next)
  return result
}

function addDays(date: Date, days: number) {
  const result = new Date(date)
  result.setDate(result.getDate() + days)
  return result.toISOString()
}

export function answerRecord(
  record: RecallRecord,
  answer: RecallAnswer,
  now = new Date(),
  mistake = ''
) {
  const next: RecallRecord = {
    ...record,
    attempts: record.attempts + 1,
    mistakes: [...record.mistakes],
    variants: [...record.variants]
  }
  if (answer === 'missed') {
    next.failures += 1
    next.successes = 0
    next.dueAt = addDays(now, 1)
    if (mistake.trim()) next.mistakes.push(mistake.trim())
  } else {
    next.successes += 1
    const interval = REVIEW_INTERVALS[Math.min(next.successes - 1, REVIEW_INTERVALS.length - 1)]
    next.dueAt = addDays(now, interval)
  }
  return next
}

export function dueRecords(
  records: readonly RecallRecord[],
  mapId: string,
  now = new Date()
) {
  const time = now.getTime()
  return records
    .filter(record => record.mapId === mapId && Date.parse(record.dueAt) <= time)
    .sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt))
}

export function mergeRecords(
  existing: readonly RecallRecord[],
  imported: readonly RecallRecord[]
) {
  const result = [...existing]
  for (const incoming of imported) {
    const current = result.find(record => recordKey(record) === recordKey(incoming))
    if (!current) {
      result.push(incoming)
      continue
    }
    const next = {
      ...incoming,
      createdAt: Date.parse(current.createdAt) < Date.parse(incoming.createdAt) ? current.createdAt : incoming.createdAt,
      attempts: Math.max(current.attempts, incoming.attempts),
      failures: Math.max(current.failures, incoming.failures),
      successes: Math.max(current.successes, incoming.successes),
      mistakes: [...current.mistakes, ...incoming.mistakes],
      variants: [...new Set([...current.variants, ...incoming.variants])]
    }
    result[result.indexOf(current)] = next
  }
  return result
}

function csvCell(value: string) {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

export function exportCsv(records: readonly RecallRecord[]) {
  const rows = records.map(record =>
    [
      record.mapId,
      record.uid,
      record.kind,
      record.createdAt,
      record.dueAt,
      String(record.attempts),
      String(record.failures),
      String(record.successes),
      JSON.stringify(record.mistakes),
      JSON.stringify(record.variants)
    ]
      .map(csvCell)
      .join(',')
  )
  return [HEADERS.join(','), ...rows].join('\r\n') + '\r\n'
}

function parseCsv(textValue: string) {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < textValue.length; i += 1) {
    const char = textValue[i]
    if (quoted) {
      if (char === '"' && textValue[i + 1] === '"') {
        cell += '"'
        i += 1
      } else if (char === '"') {
        quoted = false
      } else {
        cell += char
      }
    } else if (char === '"' && cell === '') {
      quoted = true
    } else if (char === ',') {
      row.push(cell)
      cell = ''
    } else if (char === '\n') {
      row.push(cell.replace(/\r$/, ''))
      rows.push(row)
      row = []
      cell = ''
    } else {
      cell += char
    }
  }
  if (quoted) throw Error('CSV 引号未闭合')
  if (cell || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

function jsonList(value: string) {
  try {
    return stringList(JSON.parse(value || '[]'))
  } catch {
    throw Error('CSV 的错因或变式字段不是有效 JSON')
  }
}

export function importCsv(textValue: string, now = new Date()) {
  const rows = parseCsv(textValue.trim() ? textValue : '')
  if (!rows.length) return []
  const header = rows.shift()!.map(value => value.trim())
  if (header.join(',') !== HEADERS.join(',')) throw Error('CSV 标题不匹配')
  return rows
    .filter(row => row.some(Boolean))
    .map(row => {
      if (row.length !== HEADERS.length) throw Error('CSV 列数不正确')
      const [mapId, uid, kind, createdAt, dueAt, attempts, failures, successes, mistakes, variants] = row
      const record = normalizeRecord(
        {
          mapId,
          uid,
          kind,
          createdAt,
          dueAt,
          attempts: Number(attempts),
          failures: Number(failures),
          successes: Number(successes),
          mistakes: jsonList(mistakes),
          variants: jsonList(variants)
        },
        now
      )
      if (!record) throw Error('CSV 含有无效的图 ID、节点 UID 或类型')
      return record
    })
}

export function starterTemplate(kind: RecallKind) {
  return kind === 'question'
    ? ['关键条件', '推理', '边界', '错因', '变式']
    : ['主张', '机制', '证据', '反例', '应用']
}
