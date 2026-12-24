import { compareMaps, DiffInputError } from './diff.ts'
import type { DiffReport } from './diff.ts'

type Source = { label: string; value: unknown }
type DiffPanelOptions = {
  onReport?: (report: DiffReport | undefined) => void
}

const $ = (id: string): HTMLElement => document.getElementById(id)!

let draft: Source | null = null
let mapName = ''
let baseline: Source | null = null
let current: Source | null = null
let report: DiffReport | undefined
let options: DiffPanelOptions = {}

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
    document.createTextNode(report.summary.total ? '发现 ' + report.summary.total + ' 项变化' : '两个版本没有业务差异'),
    document.createTextNode(' · 基线 ' + report.baseline.nodeCount + ' 节点 · 当前 ' + report.current.nodeCount + ' 节点 · 图 ID ' + report.mapId)
  )
}

function showError(error: unknown) {
  const message = error instanceof DiffInputError || error instanceof Error
    ? error.message
    : String(error)
  report = undefined
  renderSummary()
  options.onReport?.(undefined)
  setStatus(message, true)
}

function compareSources() {
  if (!baseline || !current) return
  try {
    report = compareMaps(baseline.value, current.value, {
      baselineLabel: baseline.label,
      currentLabel: current.label
    })
    renderSummary()
    setStatus(report.zeroBusinessChange ? '比较完成 · 只有样式变化' : '比较完成 · 变化列表已放到右侧栏')
    options.onReport?.(report)
    ;($('diff') as HTMLDialogElement).close()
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
  renderSummary()
  setStatus('当前未提交内容将与最新提交比较')
}

export function openDiffPanel(value: unknown, name: string, nextOptions: DiffPanelOptions = {}) {
  clearDiff()
  draft = { label: '未提交内容', value }
  mapName = name || ''
  options = nextOptions
  $('diff-current-name').textContent = name || '当前内存内容（未登记）'
  const dialog = $('diff') as HTMLDialogElement
  if (!dialog.open) dialog.showModal()
  compareRef()
}

$('diff-ref-compare').onclick = compareRef
$('diff-close').onclick = () => ($('diff') as HTMLDialogElement).close()
