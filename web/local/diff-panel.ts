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
  const total = report.summary.total
  summary.textContent = total
    ? `发现 ${total} 项变化 · 基线 ${report.baseline.nodeCount} 节点 · 当前 ${report.current.nodeCount} 节点`
    : '两个版本没有业务差异'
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

export function resetDiff() {
  baseline = null
  current = null
  report = undefined
  renderSummary()
  setStatus('当前未提交内容将与最新提交比较')
  options.onReport?.(undefined)
}

export function openDiffPanel(value: unknown, name: string, nextOptions: DiffPanelOptions = {}) {
  options = nextOptions
  draft = { label: '当前未提交内容', value }
  mapName = name || ''
  const input = $('diff-ref') as HTMLInputElement
  if (!input.value.trim()) input.value = 'HEAD'
  $('diff-current-name').textContent = name || '当前编辑器内容（未提交）'
  resetDiff()
}

async function readGitVersion(map: string, ref: string): Promise<Source> {
  if (!map || !ref.trim()) throw Error('当前导图没有可用的登记名称，或 ref 为空')
  const query = new URLSearchParams({ map, ref: ref.trim() })
  const response = await fetch('./git-map?' + query)
  const text = await response.text()
  if (!response.ok) throw Error(text || '无法读取 Git 版本')
  return { label: map + ' @ ' + ref.trim(), value: JSON.parse(text.replace(/^\uFEFF/, '')) }
}

export async function compareDiffRef() {
  if (!draft) return showError(Error('请先打开一份导图'))
  try {
    const ref = ($('diff-ref') as HTMLInputElement).value.trim() || 'HEAD'
    setStatus('正在读取 ' + ref + ' 并比较当前未提交内容…')
    baseline = await readGitVersion(mapName, ref)
    current = draft
    report = compareMaps(baseline.value, current.value, {
      baselineLabel: baseline.label,
      currentLabel: current.label
    })
    renderSummary()
    setStatus(report.zeroBusinessChange ? '比较完成 · 只有样式变化' : '比较完成 · 点击右侧变化高亮对应内容')
    options.onReport?.(report)
  } catch (error) {
    showError(error)
  }
}
