import { compareMaps, DiffInputError, kindName } from './diff.ts'
import type { DiffKind, DiffNodeView, DiffReport } from './diff.ts'

type Source = { label: string; value: unknown }

const $ = (id: string): HTMLElement => document.getElementById(id)!
const el = (tag: string, text?: string, className?: string) => {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  if (className) node.className = className
  return node
}

let baseline: Source | null = null
let current: Source | null = null
let report: DiffReport | undefined
let filter = 'all'

function setStatus(message: string, error = false) {
  const target = $('diff-status')
  target.textContent = message
  target.classList.toggle('error', error)
}

function setMode(mode: 'files' | 'git') {
  $('diff-files-mode').hidden = mode !== 'files'
  $('diff-git-mode').hidden = mode !== 'git'
  $('diff-files-tab').classList.toggle('active', mode === 'files')
  $('diff-git-tab').classList.toggle('active', mode === 'git')
  setStatus(mode === 'files' ? '分别选择基线和当前 .smm 文件' : '从已登记导图读取两个 Git 版本')
}

async function parseFile(file: File): Promise<unknown> {
  const text = await file.text()
  return JSON.parse(text.replace(/^\uFEFF/, ''))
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

function valueText(value: string | undefined) {
  return value === undefined || value === '' ? '（无）' : value
}

function renderCanvas() {
  const canvas = $('diff-canvas')
  canvas.replaceChildren()
  if (!report) return
  const head = el('div', undefined, 'diff-canvas-head')
  head.append(
    el('strong', report.baseline.label || '基线版本'),
    el('span', '→'),
    el('strong', report.current.label || '当前版本')
  )
  canvas.append(head)
  for (const item of report.nodes) {
    const row = el('div', undefined, 'diff-node-row')
    row.dataset.uid = item.uid
    if (item.changeIds.length) row.classList.add('changed')
    const oldCard = el('div', undefined, 'diff-node-card')
    const newCard = el('div', undefined, 'diff-node-card')
    const fill = (card: HTMLElement, node: DiffNodeView | undefined, missingText: string) => {
      if (!node) {
        card.append(el('span', missingText, 'missing'))
        return
      }
      card.append(
        el('strong', node.title),
        el('code', node.path.join(' / ')),
        el('small', node.uid)
      )
    }
    fill(oldCard, item.before, '（节点不存在）')
    fill(newCard, item.after, '（节点已删除）')
    row.append(oldCard, el('span', item.changeIds.length ? '↔' : '·', 'diff-node-arrow'), newCard)
    row.title = item.changeIds.length ? '点击展开或收起该 UID 的变化' : item.uid
    row.onclick = () => row.classList.toggle('expanded')
    canvas.append(row)
  }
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
    const row = el('button', undefined, 'diff-change ' + change.kind)
    const path = change.beforePath ?? change.afterPath
    row.dataset.uid = change.uid || ''
    row.append(
      el('strong', kindName[change.kind] + ' · ' + change.message),
      el('code', change.uid || '关系'),
      el('span', valueText(change.before) + '  →  ' + valueText(change.after)),
      el('small', path ? path.join(' / ') : '关系变化')
    )
    row.onclick = () => {
      const target = [...$('diff-canvas').querySelectorAll<HTMLElement>('.diff-node-row')]
        .find(item => item.dataset.uid === change.uid)
      target?.classList.add('expanded', 'selected')
      target?.scrollIntoView({ block: 'nearest' })
    }
    list.append(row)
  }
}

function renderReport() {
  renderSummary()
  renderCanvas()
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
    setStatus(report.zeroBusinessChange ? '比较完成 · 只有布局或样式变化' : '比较完成 · 可点击清单定位节点和关系')
    renderReport()
  } catch (error) {
    showError(error)
  }
}

async function chooseFile(side: 'before' | 'after', input: HTMLInputElement) {
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const value = await parseFile(file)
    const source = { label: file.name, value }
    if (side === 'before') {
      baseline = source
      $('diff-before-name').textContent = file.name
    } else {
      current = source
      $('diff-after-name').textContent = file.name
    }
    setStatus(baseline && current ? '文件已就绪，正在比较' : '还需要选择另一份文件')
    compareSources()
  } catch (error) {
    showError(error)
  }
}

async function loadGitMaps() {
  const select = $('diff-map') as HTMLSelectElement
  select.replaceChildren()
  try {
    const response = await fetch('./maps')
    if (!response.ok) throw Error('无法读取本机导图登记')
    const names = await response.json()
    for (const name of names) select.add(new Option(name, name))
    if (!names.length) setStatus('没有已登记的导图。请先在 .run/maps 或 local.json 配置文件', true)
  } catch (error) {
    setStatus(error instanceof Error ? error.message : String(error), true)
  }
}

async function readGitVersion(map: string, ref: string): Promise<Source> {
  if (!map || !ref.trim()) throw Error('请填写导图别名和 Git 版本')
  const query = new URLSearchParams({ map, ref: ref.trim() })
  const response = await fetch('./git-map?' + query)
  const text = await response.text()
  if (!response.ok) throw Error(text || '无法读取 Git 版本')
  return { label: map + ' @ ' + ref.trim(), value: JSON.parse(text.replace(/^\uFEFF/, '')) }
}

async function compareGit() {
  try {
    const map = ($('diff-map') as HTMLSelectElement).value
    const [oldSource, newSource] = await Promise.all([
      readGitVersion(map, ($('diff-from') as HTMLInputElement).value),
      readGitVersion(map, ($('diff-to') as HTMLInputElement).value)
    ])
    baseline = oldSource
    current = newSource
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
  ;(['diff-before-name', 'diff-after-name', 'diff-status'] as const).forEach(id => $(id).textContent = '')
  ;($('diff-filter') as HTMLSelectElement).value = 'all'
  renderReport()
}

export function openDiffPanel() {
  clearDiff()
  setMode('files')
  const dialog = $('diff') as HTMLDialogElement
  if (!dialog.open) dialog.showModal()
  loadGitMaps()
}

$('diff-files-tab').onclick = () => setMode('files')
$('diff-git-tab').onclick = () => setMode('git')
$('diff-before-file').onclick = () => ($('diff-before-input') as HTMLInputElement).click()
$('diff-after-file').onclick = () => ($('diff-after-input') as HTMLInputElement).click()
$('diff-before-input').onchange = event => chooseFile('before', event.target as HTMLInputElement)
$('diff-after-input').onchange = event => chooseFile('after', event.target as HTMLInputElement)
$('diff-git-compare').onclick = compareGit
$('diff-filter').onchange = event => {
  filter = (event.target as HTMLSelectElement).value
  renderList()
}
$('diff-close').onclick = () => ($('diff') as HTMLDialogElement).close()
