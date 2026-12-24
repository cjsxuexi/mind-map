import { compareMaps, DiffInputError, kindName } from './diff.ts'
import type { DiffKind, DiffReport } from './diff.ts'
import { architectureTree } from './diff-layout.ts'

type Source = { label: string; value: unknown }

const $ = (id: string): HTMLElement => document.getElementById(id)!
const el = (tag: string, text?: string, className?: string) => {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  if (className) node.className = className
  return node
}
const svgNs = 'http://www.w3.org/2000/svg'

let draft: Source | null = null
let mapName = ''
let baseline: Source | null = null
let current: Source | null = null
let report: DiffReport | undefined
let filter = 'all'

function setStatus(message: string, error = false) {
  const target = $('diff-status')
  target.textContent = message
  target.classList.toggle('error', error)
}

function renderSummary() {
  const summary = $('diff-summary')
  summary.replaceChildren()
  if (!report) return
  summary.append(
    el('strong', report.summary.total ? '发现 ' + report.summary.total + ' 项变化' : '两个版本没有业务差异'),
    el('span', '基线 ' + report.baseline.nodeCount + ' 节点 · 当前 ' + report.current.nodeCount + ' 节点 · 图 ID ' + report.mapId)
  )
  const kinds = Object.entries(report.summary).filter(([key, value]) =>
    !['total', 'business'].includes(key) && value
  )
  for (const [key, value] of kinds) {
    const kind = key as DiffKind
    summary.append(el('span', kindName[kind] + ' ' + String(value), 'diff-chip ' + key))
  }
}

function svgElement(tag: string, attributes: Record<string, string> = {}) {
  const node = document.createElementNS(svgNs, tag)
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value)
  return node
}

function selectArchitectureNode(uid: string) {
  for (const node of $('diff-canvas').querySelectorAll<HTMLElement>('.diff-architecture-node')) {
    const selected = node.dataset.uid === uid
    node.classList.toggle('selected', selected)
    if (selected) node.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
}

function renderArchitecture() {
  const canvas = $('diff-canvas')
  canvas.replaceChildren()
  if (!report) return
  const tree = architectureTree(report)
  const head = el('div', undefined, 'diff-canvas-head')
  head.append(
    el('strong', '当前完整架构图'),
    el('span', '未提交内容 · ' + (report.current.label || '当前内容'))
  )
  canvas.append(head)

  const viewport = el('div', undefined, 'diff-architecture-viewport')
  const svg = svgElement('svg', {
    class: 'diff-architecture',
    viewBox: `0 0 ${tree.width} ${tree.height}`,
    role: 'img',
    'aria-label': '当前导图完整架构图'
  })
  const lines = svgElement('g', { class: 'diff-architecture-lines' })
  const nodes = svgElement('g', { class: 'diff-architecture-nodes' })
  for (const link of tree.links) {
    const fromX = link.from.x + 88
    const fromY = link.from.y + 44
    const toX = link.to.x + 88
    const toY = link.to.y
    const middleY = fromY + (toY - fromY) / 2
    lines.append(svgElement('path', {
      d: `M ${fromX} ${fromY} V ${middleY} H ${toX} V ${toY}`,
      class: 'diff-architecture-link'
    }))
  }
  for (const item of tree.nodes) {
    const group = svgElement('g', {
      class: 'diff-architecture-node' + (item.changed ? ' changed' : '') + (item.removed ? ' removed' : ''),
      'data-uid': item.uid,
      tabindex: '0',
      role: 'button',
      'aria-label': item.title
    })
    group.setAttribute('transform', `translate(${item.x} ${item.y})`)
    group.append(svgElement('rect', { width: '176', height: '44', rx: '8' }))
    const title = svgElement('text', { x: '10', y: '18' })
    title.textContent = item.removed ? '删除 · ' + item.title : item.title
    const uid = svgElement('text', { x: '10', y: '35', class: 'diff-architecture-uid' })
    uid.textContent = item.uid
    group.append(title, uid)
    const select = () => selectArchitectureNode(item.uid)
    group.onclick = select
    group.onkeydown = event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        select()
      }
    }
    nodes.append(group)
  }
  svg.append(lines, nodes)
  viewport.append(svg)
  canvas.append(viewport)
}

function valueText(value: string | undefined) {
  return value === undefined || value === '' ? '（无）' : value
}

function renderList() {
  const list = $('diff-list')
  list.replaceChildren()
  if (!report) return
  const changes = report.changes.filter(change => filter === 'all' || change.kind === filter)
  if (!changes.length) {
    list.append(el('p', filter === 'all' ? '没有业务差异。' : '这个类别没有变化。'))
    return
  }
  for (const change of changes) {
    const row = el('button', undefined, 'diff-change ' + change.kind) as HTMLButtonElement
    const path = change.beforePath ?? change.afterPath
    row.dataset.uid = change.uid || ''
    row.append(
      el('strong', kindName[change.kind] + ' · ' + change.message),
      el('code', change.uid || '关系变化'),
      el('span', valueText(change.before) + '  →  ' + valueText(change.after)),
      el('small', path ? path.join(' / ') : '关系变化')
    )
    row.onclick = () => {
      if (change.uid) selectArchitectureNode(change.uid)
    }
    list.append(row)
  }
}

function renderReport() {
  renderSummary()
  renderArchitecture()
  renderList()
  $('diff-result').hidden = !report
}

function showError(error: unknown) {
  const message = error instanceof DiffInputError || error instanceof Error
    ? error.message
    : String(error)
  report = undefined
  renderReport()
  setStatus(message, true)
}

function compareSources() {
  if (!baseline || !current) return
  try {
    report = compareMaps(baseline.value, current.value, {
      baselineLabel: baseline.label,
      currentLabel: current.label
    })
    setStatus(report.zeroBusinessChange ? '比较完成 · 只有样式变化' : '比较完成 · 点击右侧变化可定位左侧节点')
    renderReport()
  } catch (error) {
    showError(error)
  }
}

async function readGitVersion(map: string, ref: string): Promise<Source> {
  if (!map || !ref.trim()) throw Error('当前导图没有可用的登记名称，或 ref 为空')
  const query = new URLSearchParams({ map, ref: ref.trim() })
  const response = await fetch('./git-map?' + query)
  const text = await response.text()
  if (!response.ok) throw Error(text || '无法读取 Git 版本')
  return { label: map + ' @ ' + ref.trim(), value: JSON.parse(text.replace(/^\uFEFF/, '')) }
}

async function compareRef() {
  if (!draft) return showError(Error('请先打开一份导图'))
  try {
    const ref = ($('diff-ref') as HTMLInputElement).value.trim() || 'HEAD'
    setStatus('正在读取 ' + ref + ' 并比较当前未提交内容…')
    baseline = await readGitVersion(mapName, ref)
    current = draft
    compareSources()
  } catch (error) {
    showError(error)
  }
}

function clearDiff() {
  baseline = null
  current = null
  report = undefined
  filter = 'all'
  ;(['diff-current-name', 'diff-status'] as const).forEach(id => $(id).textContent = '')
  ;($('diff-filter') as HTMLSelectElement).value = 'all'
  renderReport()
}

export function openDiffPanel(value: unknown, name: string) {
  clearDiff()
  draft = { label: '未提交内容', value }
  mapName = name || ''
  $('diff-current-name').textContent = name || '当前内存内容（未登记）'
  const dialog = $('diff') as HTMLDialogElement
  if (!dialog.open) dialog.showModal()
  compareRef()
}

$('diff-ref-compare').onclick = compareRef
$('diff-filter').onchange = event => {
  filter = (event.target as HTMLSelectElement).value
  renderList()
}
$('diff-close').onclick = () => ($('diff') as HTMLDialogElement).close()
