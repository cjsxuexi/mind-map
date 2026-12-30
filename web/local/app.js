import MindMap from '../../simple-mind-map/index.js'
import { flowchart } from './flowchart.ts'
import { graph } from './graph.ts'
import { observeCanvas } from './viewport.ts'
import { arrangeForest } from './forest.ts'
import { readView, configureView, memberHeading } from './view.ts'
import {
  edgePath,
  flowShape,
  incoming,
  nodePath,
  outgoing,
  removeFlowEdge,
  setFlowShape,
  updateFlowEdge
} from './flow.ts'
import { icons } from './icons.js'
import { showWiki } from './wiki-panel.ts'
import { saveWikiSnapshot, showWikiImpact } from './wiki-impact-panel.ts'
import {
  checkPublished,
  clearLink,
  publishedRaw,
  publishedNames,
  resolveTargets
} from './map-link.ts'
import {
  validateMap,
  statusName,
  severityName
} from './validator.ts'
import { compileGraph } from './graph-compiler.ts'
import {
  initialMap,
  mapLinkDialog,
  showTargets,
  updateTargets
} from './map-link-panel.ts'
import {
  openDiffPanel,
  compareDiffRef,
  selectDiffPreset
} from './diff-panel.ts'
import {
  diffEdgeMatches,
  readableDiffCode,
  readableDiffNode,
  readableDiffValue
} from './diff-view.ts'
import {
  prepare,
  project,
  meta,
  indexMap,
  rows,
  connections,
  moveNode,
  duplicate,
  syncParent,
  imageUrl,
  setImage,
  clone,
  fresh,
  label,
  pack,
  FileSession
} from './model.mjs'
import {
  answerRecord,
  createRecord,
  dueRecords,
  exportCsv,
  importCsv,
  loadRecords,
  mergeRecords,
  starterTemplate,
  saveRecords,
  upsertRecord
} from './recall.ts'
const $ = id => document.getElementById(id)
const el = (tag, text, cls) => {
  const e = document.createElement(tag)
  if (text != null) e.textContent = text
  if (cls) e.className = cls
  return e
}
const safe = fn => async (...args) => {
  try {
    return await fn(...args)
  } catch (e) {
    if (e.name !== 'AbortError') toast(e.message)
  }
}
const on = (id, fn) => ($(id).onclick = safe(fn))
const button = (text, fn, icon) => {
  const b = el('button', text)
  b.onclick = safe(fn)
  if (icon) b.dataset.icon = icon
  return b
}
let toastTimer
function toast(message) {
  $('toast').textContent = message
  $('toast').hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => ($('toast').hidden = true), 4600)
}
async function wikiIndex() {
  const response = await fetch('./wiki', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mind-map': 'wiki' },
    body: JSON.stringify({ action: 'index' })
  })
  let body = {}
  try {
    body = await response.json()
  } catch {}
  if (response.ok) return body
  // An unavailable index cannot establish that a reference is unauthorized.
  // Returning an empty index here caused every Wiki reference to become WIKI003.
  return null
}
async function inspectMap(input) {
  let index = null
  try {
    index = await wikiIndex()
  } catch {}
  return validateMap(input, { wikiIndex: index })
}
function parseFailure(message) {
  const base = validateMap(null)
  const issue = {
    ...base.issues[0],
    rule: 'MAP000',
    message: 'JSON 解析失败 · ' + message,
    fix: '修复 JSON 语法后重新校验'
  }
  return { ...base, ok: false, status: 'invalid', errors: [issue], warnings: [], issues: [issue] }
}
function showValidation(report, open = false) {
  const dialog = $('validation')
  $('validation-caption').textContent =
    '导图校验 · ' + statusName[report.status]
  $('validation-state').textContent =
    (report.ok ? '可继续打开' : '已阻止打开') +
    ' · 错误 ' + report.errors.length +
    ' · 警告 ' + report.warnings.length +
    (report.mapId ? ' · 图 ID ' + report.mapId : '')
  const list = $('validation-list')
  list.replaceChildren()
  if (!report.issues.length) {
    list.append(el('p', '没有问题。'))
  } else {
    for (const issue of report.issues) {
      const row = el('button', null, 'validation-issue ' + issue.severity)
      row.append(
        el('strong', issue.rule + ' · ' + severityName[issue.severity]),
        el('code', issue.path + (issue.uid ? ' · UID ' + issue.uid : '')),
        el('span', issue.message),
        el('small', '修复：' + issue.fix)
      )
      row.onclick = () => {
        if (issue.uid && idx?.has(issue.uid)) {
          dialog.close()
          navigate(issue.uid)
        }
      }
      row.disabled = !(issue.uid && idx?.has(issue.uid))
      list.append(row)
    }
  }
  if (open && !dialog.open) dialog.showModal()
}
const mobile = () => innerWidth <= 760
const sidebar = document.querySelector('aside')
sidebar.hidden = mobile()
window.matchMedia('(max-width: 760px)').addEventListener('change', e => {
  if (graphMode) sidebar.hidden = e.matches
})
const draftKey = 'map-local-draft-v1'
let targets = new Set()
let graphMode,
  flowMode,
  doc,
  idx,
  edges,
  engine,
  selected,
  focus,
  collapsed,
  returns,
  history,
  position,
  saved,
  session,
  bare,
  filename,
  example
let saving = false,
  cacheError = false,
  version = 0,
  sidebarTab = 'overview',
  diffHighlight = null,
  recallRecords = [],
  studyActive = false,
  studyReveal = 0,
  studySnapshot = null,
  studyTarget = ''
const viewport = observeCanvas($('canvas'), () => engine)
function dirty() {
  return saved !== doc
}
function ready() {
  if (saving) {
    toast('正在写入，请稍候')
    return false
  }
  return !doc || !dirty() || confirm('有尚未保存的改动。放弃改动并打开其他图？')
}
function status() {
  $('resetGraph').hidden = !graphMode || selected === doc.root.data.uid
  $('undo').disabled = position <= 0
  $('redo').disabled = position >= history.length - 1
  $('save').disabled = saving
  $('state').classList.toggle('dirty', dirty())
  const state = saving
    ? '写入中'
    : dirty()
    ? '未保存' + (cacheError ? ' · 草稿缓存失败' : '')
    : session
    ? '已保存'
    : example
    ? '本机示例'
    : '已打开'
  $('state').textContent =
    state + (filename && !example ? ' · ' + filename : '')
  $('state').title = filename || state
  $('back').hidden = !returns.length
  $('focus').disabled = !selected || selected === focus
  $('isolate').disabled = !idx.get(selected)?.parent
  for (const b of $('samples').children)
    b.classList.toggle('active', example === b.dataset.name)
}
function remember() {
  try {
    if (dirty()) {
      localStorage.setItem(
        draftKey,
        JSON.stringify({ expires: Date.now() + 86400000, doc, filename, bare })
      )
    } else {
      const prev = JSON.parse(localStorage.getItem(draftKey) || 'null')
      if (prev && meta(prev.doc).mapId === meta(doc).mapId)
        localStorage.removeItem(draftKey)
    }
    cacheError = false
  } catch {
    cacheError = true
    toast('本地草稿不可用，改动仍在内存，请另存文件')
  }
  status()
}
function recallMapId() {
  return doc ? meta(doc).mapId : ''
}
function loadRecallRecords() {
  try {
    recallRecords = loadRecords(window.localStorage)
  } catch {
    recallRecords = []
    toast('复习记录不可用，仍可浏览导图')
  }
  renderRecall()
}
function persistRecall() {
  try {
    saveRecords(window.localStorage, recallRecords)
  } catch {
    toast('复习记录保存失败')
  }
  renderRecall()
}
function recallRows() {
  const mapId = recallMapId()
  return recallRecords
    .filter(record => record.mapId === mapId)
    .sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt))
}
function renderRecall() {
  const list = $('recallQueue')
  if (!list || !doc) return
  list.replaceChildren()
  const rows = recallRows()
  const due = dueRecords(rows, recallMapId())
  list.append(el('p', rows.length
    ? `当前图有 ${rows.length} 个复习项，其中 ${due.length} 个到期。`
    : '还没有复习项。先选中一个节点并标记为题目或文章。'))
  for (const record of rows) {
    const stale = !idx.has(record.uid)
    const row = el('div', null, 'recall-row' + (stale ? ' stale' : ''))
    const action = button(
      stale ? '来源已失效 · ' + record.uid : label(idx.get(record.uid).node),
      () => {
        if (stale) return toast('来源已失效，不会按同名节点自动绑定')
        pick(record.uid, true)
      }
    )
    row.append(
      action,
      el('small', `${record.kind === 'question' ? '题目' : '文章'} · 到期 ${record.dueAt.slice(0, 10)} · 错因 ${record.mistakes.length} 条`)
    )
    list.append(row)
  }
  renderStudy()
}
function currentRecall() {
  return recallRecords.find(
    record => record.mapId === recallMapId() && record.uid === studyTarget
  )
}
function renderStudy() {
  const pane = $('studyPane')
  if (!pane) return
  pane.hidden = !studyActive
  if (!studyActive) return
  const record = currentRecall()
  const node = idx.get(studyTarget)?.node
  $('studyState').textContent =
    `${record?.kind === 'article' ? '文章复习' : '题目自测'} · ${node ? label(node) : studyTarget} · ` +
    (studyReveal === 0 ? '只看题面，先自行复述' : studyReveal === 1 ? '提示已揭晓，再回忆答案' : '答案已揭晓，可记录结果')
  $('studyReveal').textContent = studyReveal === 0 ? '揭晓提示' : '揭晓答案'
  $('studyReveal').disabled = studyReveal >= 2
  $('studyCorrect').disabled = studyReveal < 2
}
function startStudy(record) {
  if (!doc || graphMode || flowMode) return toast('自测请在普通导图视图中进行')
  if (!record || !idx.has(record.uid)) return toast('复习项来源已失效，请检查队列')
  studySnapshot = snapshot()
  studyTarget = record.uid
  studyActive = true
  studyReveal = 0
  selected = record.uid
  collapsed = new Set(studySnapshot.collapsed)
  const node = idx.get(record.uid).node
  for (const child of node.children || []) collapsed.add(child.data.uid)
  document.body.classList.add('study-active')
  setSidebarTab('recall')
  draw(studySnapshot.view)
  showInfo()
  renderStudy()
  status()
}
function stopStudy() {
  if (!studyActive) return
  const snapshot = studySnapshot
  studyActive = false
  studyReveal = 0
  studySnapshot = null
  studyTarget = ''
  document.body.classList.remove('study-active')
  if (snapshot) {
    focus = snapshot.focus
    selected = idx.has(snapshot.selected) ? snapshot.selected : doc.root.data.uid
    collapsed = snapshot.collapsed
    draw(snapshot.view)
  }
  setSidebarTab('overview')
  showInfo()
  status()
  renderStudy()
  renderRecall()
}
function revealStudy() {
  if (!studyActive) return
  const node = idx.get(studyTarget)?.node
  if (!node) return stopStudy()
  studyReveal += 1
  if (studyReveal === 1 && node.children?.[0]) collapsed.delete(node.children[0].data.uid)
  if (studyReveal >= 2) for (const child of node.children || []) collapsed.delete(child.data.uid)
  draw()
  showInfo()
  renderStudy()
}
function answerStudy(answer) {
  const record = currentRecall()
  if (!record || studyReveal < 2) return toast('请先揭晓答案')
  const apply = mistake => {
    recallRecords = upsertRecord(recallRecords, answerRecord(record, answer, new Date(), mistake))
    persistRecall()
    stopStudy()
  }
  if (answer === 'missed') {
    dialog('记录错因', [['memo', '这次漏掉的条件或错因', '']], apply)
    return
  }
  apply('')
}
function addRecall(kind) {
  if (!doc || !selected || studyActive) return
  const existing = recallRecords.find(record => record.mapId === recallMapId() && record.uid === selected)
  recallRecords = upsertRecord(
    recallRecords,
    existing ? { ...existing, kind } : createRecord(recallMapId(), selected, kind)
  )
  persistRecall()
  toast(existing ? '该节点已在复习清单中' : '已加入复习清单')
}
function addRecallTemplate() {
  if (!doc || !selected || studyActive) return
  const record = recallRecords.find(item => item.mapId === recallMapId() && item.uid === selected)
  const kind = record?.kind || 'question'
  const parent = idx.get(selected)?.node
  if (!parent) return
  commit(next => {
    const target = indexMap(next).get(selected).node
    const children = target.children || (target.children = [])
    for (const text of starterTemplate(kind)) children.push({ data: { text, uid: fresh() }, children: [] })
  })
  toast(`已生成${kind === 'question' ? '题目' : '文章'}起步结构`)
}
function startRecall() {
  const record = dueRecords(recallRows(), recallMapId()).find(item => idx.has(item.uid))
  if (!record) return toast(recallRows().length ? '到期项的来源已失效' : '当前图没有到期复习项')
  startStudy(record)
}
function exportRecall() {
  const csv = exportCsv(recallRecords)
  const link = el('a')
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  link.download = 'mind-map-recall.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 2000)
  toast('已请求下载复习 CSV')
}
async function importRecall(file) {
  if (!file) return
  try {
    const incoming = importCsv(await file.text())
    recallRecords = mergeRecords(recallRecords, incoming)
    persistRecall()
    toast(`已导入 ${incoming.length} 条复习记录`)
  } catch (error) {
    toast('导入失败 · ' + error.message)
  }
}
function openDoc(
  item,
  name,
  source = null,
  sample = '',
  edited = false,
  link = null
) {
  studyActive = false
  studyReveal = 0
  studySnapshot = null
  studyTarget = ''
  document.body.classList.remove('study-active')
  const view = readView(item.doc)
  const ancestors =
    link && resolveTargets(link, meta(item.doc).mapId, view.idx, view.graph)
  $('toast').hidden = true
  if (!link) clearLink(sample)
  doc = item.doc
  graphMode = view.graph
  flowMode = view.flow
  idx = view.idx
  edges = view.edges
  configureView(graphMode, flowMode)
  document.title = (meta(doc).title || label(doc.root)) + ' · 图迹'
  targets = new Set(link?.ids)
  selected = link?.ids[0] ?? doc.root.data.uid
  focus = null
  returns = []
  collapsed = new Set(
    graphMode
      ? []
      : [...idx.values()]
          .filter(
            r =>
              r.node.data.expand === false ||
              (idx.size > 300 && r.path.length >= 2)
          )
          .map(r => r.uid)
  )
  ancestors?.forEach(id => collapsed.delete(id))
  showTargets($('linkTargets'), targets, idx, navigate, exitTargets)
  history = [doc]
  position = 0
  saved = edited ? null : doc
  filename = name
  session = source
  bare = item.bare
  example = sample
  $('mapLink').disabled = item.upgrade || !name
  $('mapLink').title = $('mapLink').disabled
    ? '请将完整 SMM 登记到本机 maps 后从网页入口打开'
    : '为 ' + name + ' 生成整图或节点链接'
  $('search').value = ''
  $('hits').hidden = true
  clearDiffChanges()
  openDiffPanel(doc, filename, { onReport: showDiffChanges })
  draw()
  setSidebarTab('overview')
  showInfo()
  loadRecallRecords()
  status()
}
function exitTargets() {
  targets.clear()
  showTargets($('linkTargets'), targets, idx, navigate, exitTargets)
  clearLink(example)
  pick(doc.root.data.uid)
}
on('mapLink', async () => {
  if (dirty()) return toast('当前有未保存修改，请先保存并打开已登记的导图')
  const current = doc
  await checkPublished(filename, current)
  if (current !== doc || document.querySelector('dialog[open]')) return
  mapLinkDialog({
    file: filename,
    mapId: meta(doc).mapId,
    title: meta(doc).title || label(doc.root),
    idx,
    graph: graphMode,
    selected,
    targets,
    toast
  })
})
function commit(fn) {
  const next = clone(doc)
  const target = fn(next)
  if (target) selected = target
  doc = next
  history = history.slice(0, position + 1)
  history.push(doc)
  if (history.length > 36) history.shift()
  position = history.length - 1
  refresh()
}
function step(delta) {
  if (!history[position + delta]) return
  position += delta
  doc = history[position]
  refresh()
}
function refresh() {
  idx = indexMap(doc)
  edges = connections(doc)
  openDiffPanel(doc, filename, { onReport: showDiffChanges })
  clearDiffChanges()
  if (targets.size)
    showTargets($('linkTargets'), targets, idx, navigate, exitTargets)
  if (!idx.has(selected)) selected = doc.root.data.uid
  if (focus && !idx.has(focus)) {
    focus = null
    returns = []
  }
  draw(viewport.manualView())
  showInfo()
  renderRecall()
  remember()
}
function paintDiffHighlight() {
  const highlight = diffHighlight
  const uids = highlight?.uids || new Set()
  const related = highlight?.related || new Set()
  for (const node of document.querySelectorAll('#canvas [data-uid]')) {
    const uid = node.dataset.uid
    node.classList.toggle('diff-change-highlight', uids.has(uid))
    node.classList.toggle('diff-change-related', related.has(uid))
  }
  for (const wire of document.querySelectorAll('#canvas [data-from][data-to]')) {
    const from = wire.dataset.from
    const to = wire.dataset.to
    const highlighted = !!from && !!to && !!highlight?.edge &&
      diffEdgeMatches(highlight.edge, from, to)
    wire.classList.toggle(
      'diff-change-highlight',
      highlighted
    )
    wire.classList.toggle(
      'diff-change-related',
      uids.has(from) && related.has(to) || uids.has(to) && related.has(from)
    )
  }
}
function paint() {
  if (targets.size) updateTargets($('linkTargets'), selected)
  if (graphMode) {
    const activeSelection = sidebarTab === 'diff' || sidebarTab === 'recall' ? '' : selected
    $('stats').textContent = engine.highlight(activeSelection, targets)
    for (const b of $('legend').children)
      b.classList.toggle('active', b.dataset.group === selected)
    $('graphHint').textContent =
      selected === doc.root.data.uid
        ? '点选节点查看上下游 · 拖动调整位置'
        : '点击空白处或按 Esc 显示全部'
    for (const wire of document.querySelectorAll('#canvas [data-from][data-to]'))
      wire.classList.toggle(
        'diff-change-highlight',
        false
      )
    paintDiffHighlight()
    return
  }
  if (flowMode) {
    $('stats').textContent = engine.highlight(sidebarTab === 'overview' ? selected : '', targets)
    paintDiffHighlight()
    $('scale').textContent = Math.round(engine.view.scale * 100) + '%'
    return
  }
  let count = 0
  function mark(n) {
    if (!n) return
    count++
    const group = n.group?.node
    if (group?.isConnected) {
      group.dataset.uid = n.uid
      group.classList.toggle(
        'chosen',
        sidebarTab !== 'diff' && sidebarTab !== 'recall' && selected === n.uid
      )
      group.classList.toggle('wiki-target', targets.has(n.uid))
    }
    n.children?.forEach(mark)
  }
  engine.renderer.getAllRenderRoot().forEach(mark)
  paintDiffHighlight()
  $('stats').textContent =
    count + ' / ' + idx.size + ' 节点　·　' + edges.length + ' 条关系'
  $('scale').textContent = Math.round(engine.view.scale * 100) + '%'
}
function draw(previous = null) {
  $('network').disabled = !edges.length
  const serial = ++version
  engine?.destroy()
  $('canvas').replaceChildren()
  $('legend').replaceChildren()
  if (graphMode) {
    const root = doc.root.data.uid
    const graphLayout = doc.root.data.mmMeta?.graphLayout
    engine = graph({
      canvas: $('canvas'),
      idx,
      edges,
      root,
      positions: Array.isArray(graphLayout?.nodes) ? graphLayout.nodes : [],
      choose: id => {
        if (sidebarTab === 'diff' || sidebarTab === 'recall') {
          selected = id
          paint()
        } else pick(id, id !== root)
      },
      edit: id => {
        if (sidebarTab === 'diff' || sidebarTab === 'recall') selected = id
        else pick(id, true)
        if (sidebarTab !== 'recall' && !studyActive) editNode()
      },
      edgeSelected: edge => {
        if (sidebarTab === 'diff' || sidebarTab === 'recall' || studyActive) return
        if (!idx.has(edge.from)) return
        selected = edge.from
        showInfo(true)
        editEdge(edge)
      },
      scaleChanged: s => {
        $('scale').textContent = Math.round(s * 100) + '%'
      },
      positionsChanged: positions => {
        commit(next => {
          const data = next.root.data
          const meta = (data.mmMeta ||= {})
          const current =
            meta.graphLayout &&
            typeof meta.graphLayout === 'object' &&
            !Array.isArray(meta.graphLayout)
              ? meta.graphLayout
              : { version: 1, nodes: [], edges: [] }
          const nodes = Array.isArray(current.nodes) ? current.nodes : []
          const byUid = new Map(
            nodes
              .filter(node => node && typeof node.uid === 'string')
              .map(node => [node.uid, node])
          )
          positions.forEach(position => {
            const previous = byUid.get(position.uid)
            byUid.set(position.uid, {
              ...(previous || {}),
              uid: position.uid,
              x: position.x,
              y: position.y
            })
          })
          current.version = 1
          current.nodes = [...byUid.values()]
          data.mmMeta = meta
          meta.graphLayout = current
        })
      }
    })
    for (const [id] of engine.groups) {
      const b = button(label(idx.get(id).node), () =>
        pick(selected === id ? root : id, true)
      )
      b.dataset.group = id
      b.style.setProperty('--dot', engine.color(id))
      $('legend').append(b)
    }
    const hint = el('span')
    hint.id = 'graphHint'
    $('legend').append(hint)
    viewport.restore(previous)
    paint()
    return
  }
  if (flowMode) {
    engine = flowchart({
      canvas: $('canvas'),
      idx,
      edges,
      root: doc.root.data.uid,
      choose: id => pick(id, true),
      edit: id => {
        pick(id, true)
        editNode()
      },
      scaleChanged: s => {
        $('scale').textContent = Math.round(s * 100) + '%'
      }
    })
    viewport.restore(previous)
    paint()
    return
  }
  const layout = focus ? 'logicalStructure' : doc.layout
  const config = doc.theme?.config || {}
  // Only allow numeric presentation options from imported files.
  const cfg = {
    lineStyle: config.lineStyle === 'straight' ? 'straight' : 'curve',
    lineWidth: 1.6,
    lineColor: '#96aaba',
    paddingX: 13,
    paddingY: 7,
    showLineMarker: !!config.showLineMarker,
    backgroundColor: 'transparent',
    imgMaxWidth: 115,
    imgMaxHeight: 72,
    root: {
      color: '#fff',
      fillColor: '#163753',
      fontSize: 18,
      borderRadius: 11,
      paddingX: 20,
      paddingY: 14
    },
    second: {
      fontWeight: 'bold',
      fontSize: 15,
      marginX: 44,
      marginY: 18,
      borderRadius: 9
    },
    node: {
      fontSize: 14,
      marginX: 37,
      marginY: 8,
      borderRadius: 7,
      borderWidth: 1,
      borderColor: '#c2d2e1',
      fillColor: '#ffffff'
    }
  }
  for (const key of ['node', 'second'])
    for (const dim of ['marginX', 'marginY']) {
      const n = config[key]?.[dim]
      if (Number.isFinite(n) && n > 0 && n < 150) cfg[key][dim] = n
    }
  engine = new MindMap({
    el: $('canvas'),
    data: project(doc, focus, collapsed),
    initRootNodePosition: previous?.rootPosition ?? null,
    layout,
    themeConfig: cfg,
    readonly: true,
    fitPadding: 24,
    mousewheelAction: 'zoom',
    scaleRatio: 0.12,
    customCheckEnableShortcut: () => false,
    isShowCreateChildBtnIcon: false,
    enableDragModifyNodeWidth: false,
    openPerformance: new URL(location.href).searchParams.get('perf') === '1'
  })
  let first = true
  engine.on('node_tree_render_end', () => {
    if (serial !== version) return
    arrangeForest(engine.renderer.getAllRenderRoot(), engine.opt.openPerformance)
    if (first) {
      first = false
      viewport.restore(previous)
    }
    paint()
  })
  engine.on('node_click', (n, e) => {
    if (e.detail === 2) {
      if (e.target.closest('image')) preview()
      else {
        if (sidebarTab === 'diff' || sidebarTab === 'recall') {
          selected = n.uid
          paint()
        }
        if (sidebarTab !== 'recall' && !studyActive) editNode()
      }
      return
    }
    if (sidebarTab === 'diff' || sidebarTab === 'recall') {
      selected = n.uid
      paint()
    } else pick(n.uid, true)
  })
  engine.on('expand_btn_click', node => {
    if (node.getData('expand')) collapsed.delete(node.uid)
    else collapsed.add(node.uid)
  })
  engine.on('view_data_change', () => {
    $('scale').textContent = Math.round(engine.view.scale * 100) + '%'
  })
  engine.on('node_img_dblclick', n => {
    pick(n.uid, true)
    preview()
  })
  engine.on('node_mousedown', (n, e) => {
    if (e.button !== 0 || !idx.get(n.uid)?.parent || focus || studyActive) return
    e.stopPropagation()
    let dest
    function hover(evt) {
      dest = document
        .elementFromPoint(evt.clientX, evt.clientY)
        ?.closest('[data-uid]')?.dataset.uid
      document
        .querySelectorAll('.drop')
        .forEach(g => g.classList.remove('drop'))
      if (dest && dest !== n.uid)
        engine.renderer.findNodeByUid(dest)?.group.node.classList.add('drop')
    }
    document.addEventListener('mousemove', hover)
    document.addEventListener(
      'mouseup',
      safe(evt => {
        document.removeEventListener('mousemove', hover)
        document
          .querySelectorAll('.drop')
          .forEach(g => g.classList.remove('drop'))
        if (
          dest &&
          dest !== n.uid &&
          Math.hypot(evt.clientX - e.clientX, evt.clientY - e.clientY) > 10
        )
          relocate(n.uid, dest)
      }),
      { once: true, capture: true }
    )
  })
}
on('resetGraph', () => pick(doc.root.data.uid))
function snapshot() {
  return {
    focus,
    selected,
    collapsed: new Set(collapsed),
    view: viewport.snapshot()
  }
}
function pick(id, open = false, keepChanges = false) {
  selected = id
  if (open) sidebar.hidden = false
  showInfo(keepChanges)
  status()
  paint()
}
function navigate(id) {
  let row = idx.get(id)
  if (!row) return toast('未找到该节点')
  if (graphMode || flowMode) {
    pick(id, true)
    engine.reveal(id)
    return
  }
  returns.push(snapshot())
  if (focus && !indexMap({ root: idx.get(focus).node }).has(id)) focus = null
  while (row.parent) {
    collapsed.delete(row.parent.data.uid)
    row = idx.get(row.parent.data.uid)
  }
  selected = id
  draw()
  showInfo()
  status()
  const live = engine
  const locate = () => {
    live.off('node_tree_render_end', locate)
    requestAnimationFrame(() => {
      if (live !== engine) return
      const n = live.renderer.findNodeByUid(id)
      if (n && live.view.scale < 0.78) {
        live.view.setScale(0.95)
        live.renderer.moveNodeToCenter(n)
      }
      paint()
    })
  }
  live.on('node_tree_render_end', locate)
  if (mobile()) sidebar.hidden = true
}
on('back', () => {
  const s = returns.pop()
  if (!s) return
  focus = idx.has(s.focus) ? s.focus : null
  selected = idx.has(s.selected) ? s.selected : doc.root.data.uid
  collapsed = s.collapsed
  draw(s.view)
  showInfo()
  status()
})
on('focus', () => {
  returns.push(snapshot())
  focus = selected
  collapsed.delete(focus)
  draw()
  showInfo()
  status()
  if (mobile()) sidebar.hidden = true
})
on('isolate', () => {
  returns.push(snapshot())
  for (const n of idx.get(selected).parent.children)
    if (n.data.uid !== selected) collapsed.add(n.data.uid)
  collapsed.delete(selected)
  draw()
  status()
})
$('level').onchange = e => {
  if (!e.target.value) return
  returns.push(snapshot())
  const level = e.target.value === 'all' ? Infinity : Number(e.target.value)
  const root = focus ? { root: idx.get(focus).node } : doc
  for (const r of rows(root))
    if (r.path.length > level) collapsed.add(r.uid)
    else collapsed.delete(r.uid)
  e.target.value = ''
  draw()
  status()
}
on('minus', () => engine.view.narrow())
on('plus', () => engine.view.enlarge())
on('fit', viewport.fit)
on('undo', () => step(-1))
on('redo', () => step(1))
on('sidebar', () => {
  sidebar.hidden = !sidebar.hidden
})
on('closeValidation', () => $('validation').close())
on('validate', async () => {
  if (!doc) return toast('请先打开一份导图')
  showValidation(await inspectMap(doc), true)
})
on('compile', async () => {
  if (!doc) return
  const result = compileGraph(doc, { wikiIndex: await wikiIndex() })
  if (!result.ok) {
    showValidation(result.report, true)
    toast('编译失败，未写入文件')
    return
  }
  doc = result.doc
  edges = connections(doc)
  saved = null
  draw()
  showInfo()
  await save()
})
on('overviewTab', () => {
  if (studyActive) return stopStudy()
  diffHighlight = null
  setSidebarTab('overview')
  showInfo(true)
})
on('diffTab', () => {
  if (studyActive) return toast('请先退出自测')
  if (!doc) return toast('请先打开一份导图')
  setSidebarTab('diff')
})
on('recallTab', () => {
  if (!doc) return toast('请先打开一份导图')
  setSidebarTab('recall')
  renderRecall()
})
on('recallQuestion', () => addRecall('question'))
on('recallArticle', () => addRecall('article'))
on('recallTemplate', addRecallTemplate)
on('recallStart', startRecall)
on('studyReveal', revealStudy)
on('studyMissed', () => answerStudy('missed'))
on('studyCorrect', () => answerStudy('correct'))
on('studyStop', stopStudy)
on('recallExport', exportRecall)
on('recallImport', () => $('recallCsv').click())
$('recallCsv').onchange = safe(e => {
  const file = e.target.files[0]
  e.target.value = ''
  return importRecall(file)
})
on('diff-ref-compare', () => compareDiffRef())
on('diff-ref-preset', () => selectDiffPreset())
function hits() {
  if (studyActive) {
    $('hits').hidden = true
    return
  }
  const q = $('search')
      .value.trim()
      .toLowerCase(),
    box = $('hits')
  box.replaceChildren()
  box.hidden = !q
  if (!q || !idx) return
  const results = [...idx.values()].filter(
    r =>
      r.uid.toLowerCase() === q ||
      label(r.node)
        .toLowerCase()
        .includes(q)
  )
  results.sort(
    (a, b) =>
      Number(b.uid.toLowerCase() === q) - Number(a.uid.toLowerCase() === q)
  )
  for (const r of results.slice(0, 40)) {
    const b = button(label(r.node), () => {
      box.hidden = true
      navigate(r.uid)
    })
    b.append(el('small', r.path.join(' / ') + '  ·  ' + r.uid))
    box.append(b)
  }
  if (!results.length) box.append(el('div', '未找到匹配的节点'))
}
$('search').oninput = hits
$('search').onfocus = hits
$('search').onkeydown = e => {
  if (e.key === 'Enter')
    $('hits')
      .querySelector('button')
      ?.click()
}
function showDetailsPane() {
  setSidebarTab('overview')
  sidebar.scrollTop = 0
}
function setSidebarTab(tab) {
  sidebarTab = tab
  const overview = tab === 'overview'
  const diff = tab === 'diff'
  const recall = tab === 'recall'
  $('info').hidden = !overview
  $('diffPane').hidden = !diff
  $('recallPane').hidden = !recall
  $('overviewTab').setAttribute('aria-selected', String(overview))
  $('diffTab').setAttribute('aria-selected', String(diff))
  $('recallTab').setAttribute('aria-selected', String(recall))
  $('overviewTab').classList.toggle('active', overview)
  $('diffTab').classList.toggle('active', diff)
  $('recallTab').classList.toggle('active', recall)
  if (engine && (!graphMode || typeof engine.highlight === 'function')) paint()
}
function chip(id) {
  const b = button(idx.has(id) ? label(idx.get(id).node) : id, () =>
    navigate(id)
  )
  if (graphMode) {
    b.className = 'with-dot'
    b.style.setProperty(
      '--dot',
      engine.color(engine.nodes.get(id)?.group || id)
    )
  }
  return b
}
function relation(e, id, edgeIndex, editable = false) {
  const div = el('div', null, 'rel'),
    out = e.from === id,
    target = out ? e.to : e.from,
    mark = e.kind === '<-->' ? '↔' : e.kind === '-.->' ? '⇢' : '→'
  if (id) {
    div.title = mark === '↔' ? '双向' : out ? '从当前节点发出' : '指向当前节点'
    const body = el('div', null, 'rel-body')
    body.append(
      el(
        'span',
        (out ? mark : mark === '↔' ? '↔' : mark === '⇢' ? '⇠' : '←') +
          ' ' +
          (e.label || '')
      ),
      chip(target),
      el('small', '路径：' + nodePath(idx, target), 'rel-path')
    )
    div.append(body)
    if (editable && edgeIndex !== undefined) {
      const actions = el('span', null, 'rel-actions')
      actions.append(
        button('编辑', () => editFlowEdge(edgeIndex)),
        button('删除', () => deleteFlowEdge(edgeIndex))
      )
      div.append(actions)
    }
  } else {
    div.append(chip(e.from), el('span', mark), chip(e.to))
    if (e.label) div.append(el('small', e.label))
  }
  if (graphMode && !focus && e.edgeId) {
    const actions = el('span', null, 'rel-actions')
    actions.append(
      button('编辑', () => editEdge(e)),
      button('删除', () => {
        if (!confirm('删除这条关系？')) return
        commit(next => {
          next.root.data.mmMeta.edges = next.root.data.mmMeta.edges.filter(
            item => item.edgeId !== e.edgeId
          )
        })
      })
    )
    div.append(actions)
  }
  return div
}
function flowNodeOptions() {
  return [...idx.values()]
    .filter(r => !['overview', 'group'].includes(r.node.data.role || ''))
    .map(r => [r.path.join(' / ') + ' · ' + r.uid, r.uid])
}

function edgeDialog(index = -1) {
  const old = index >= 0 ? edges[index] : null
  const options = flowNodeOptions()
  const first = options.find(([, uid]) => uid !== selected)?.[1]
  if (!first) return toast('没有可连接的节点')
  dialog(
    old ? '编辑流程关系' : '添加流程关系',
    [
      ['from', '起点', options],
      ['to', '终点', options],
      [
        'kind',
        '方向',
        [
          ['单向 →', '-->'],
          ['虚线 ⇢', '-.->'],
          ['双向 ↔', '<-->']
        ]
      ],
      ['label', '条件或说明', old?.label || '']
    ],
    (from, to, kind, text) => {
      const next = { from, to, kind, label: text.trim() }
      if (old && (old.from !== from || old.to !== to)) {
        const before = edgePath(idx, old)
        const after = edgePath(idx, next)
        if (
          !confirm(
            '即将改道这条关系。\n\n原路径：' +
              before +
              '\n新路径：' +
              after +
              '\n\n只会修改当前关系，其他同端点条件保持不变。继续？'
          )
        )
          return
      }
      commit(nextDoc => { updateFlowEdge(nextDoc, index, next) })
    }
  )
  $('from').value = old?.from || selected
  $('to').value = old?.to || first
  $('kind').value = old?.kind || '-->'
}

function editFlowEdge(index) {
  if (!flowMode) return
  edgeDialog(index)
}

function deleteFlowEdge(index) {
  const edge = edges[index]
  if (!edge) return toast('关系已不存在，请重新打开详情')
  if (
    !confirm(
      '即将删除这条关系。\n\n路径：' +
        edgePath(idx, edge) +
        '\n条件：' +
        (edge.label || '无') +
        '\n\n删除前会保留其他并行关系。继续？'
    )
  )
    return
  commit(nextDoc => { removeFlowEdge(nextDoc, index) })
}

function flowControls() {
  const box = $('flowControls')
  box.replaceChildren()
  if (!flowMode) return
  const panel = el('div', null, 'flow-controls')
  panel.append(el('h3', '流程节点'))
  const labelEl = el('label', '判断框样式')
  const select = el('select')
  for (const [name, value] of [
    ['标准菱形', 'diamond'],
    ['紧凑菱形', 'compact-diamond'],
    ['圆角矩形', 'rounded-rectangle']
  ])
    select.add(new Option(name, value))
  select.value = flowShape(idx.get(selected).node.data)
  select.onchange = safe(() =>
    commit(nextDoc => {
      setFlowShape(indexMap(nextDoc).get(selected).node.data, select.value)
    })
  )
  labelEl.append(select)
  panel.append(labelEl)
  panel.append(button('添加条件关系', () => edgeDialog(), 'branch'))
  box.append(panel)
}

function editEdge(edge) {
  if (focus) return toast('聚焦时仅供阅读，请先返回')
  dialog(
    '编辑关系',
    [
      ['label', '关系标签', edge.label || ''],
      [
        'kind',
        '方向',
        [
          ['单向', '-->'],
          ['双向', '<-->'],
          ['虚线', '-.->']
        ]
      ]
    ],
    (labelText, kind) => {
      commit(next => {
        const item = next.root.data.mmMeta.edges.find(
          candidate => candidate.edgeId === edge.edgeId
        )
        if (!item) return
        item.label = labelText
        item.kind = kind
      })
    }
  )
}
function addEdge() {
  if (focus) return toast('聚焦时仅供阅读，请先返回')
  const options = [...idx.values()]
    .filter(row => row.uid !== selected)
    .map(row => [row.path.join(' / '), row.uid])
  if (!options.length) return toast('没有可连接的节点')
  dialog(
    '新增关系',
    [
      ['target', '目标节点', options],
      ['label', '关系标签', ''],
      [
        'kind',
        '方向',
        [
          ['单向', '-->'],
          ['双向', '<-->'],
          ['虚线', '-.->']
        ]
      ]
    ],
    (target, labelText, kind) => {
      if (!target || target === selected) return
      commit(next => {
        next.root.data.mmMeta.edges.push({
          edgeId: fresh(),
          from: selected,
          to: target,
          label: labelText,
          kind
        })
      })
    }
  )
}
function showInfo(keepChanges = false) {
  if (!keepChanges && !studyActive) showDetailsPane()
  const { node, path, parent } = idx.get(selected),
    d = node.data
  flowControls()
  const masked = studyActive && selected === studyTarget && studyReveal < 2
  $('crumb').textContent = path.slice(0, -1).join('  /  ') || '全图概览'
  $('title').textContent = label(node)
  $('uid').textContent = selected
  $('note').textContent = masked ? '（自测中，揭晓答案后查看）' : d.note || '暂无备注'
  if (masked) $('refs').replaceChildren()
  else showWiki($('refs'), d.wikiRefs, !!focus, toast, refs => {
    if (focus || idx.get(selected)?.node.data !== d) return
    commit(next => {
      indexMap(next).get(selected).node.data.wikiRefs = refs
    })
  })
  const url = masked ? '' : imageUrl(doc, d)
  $('thumb').hidden = !url
  $('remove').hidden = !d.image
  if (url) $('thumb').src = url
  else $('thumb').removeAttribute('src')
  $('photo').lastChild.textContent = url
    ? '替换图片'
    : d.image
    ? '无法读取，选择本地图'
    : '添加图片'
  $('photo').title = '也可以按 Ctrl+V 粘贴截图'
  $('duplicate').disabled = $('move').disabled = !parent || !!focus || studyActive
  $('edit').disabled = $('add').disabled = $('photo').disabled = $(
    'remove'
  ).disabled = !!focus || studyActive
  const list = $('relations')
  list.replaceChildren()
  const incomingEdges = edges
    .map((edge, index) => ({ edge, index }))
    .filter(({ edge }) => incoming(edge, selected))
  const outgoingEdges = edges
    .map((edge, index) => ({ edge, index }))
    .filter(({ edge }) => outgoing(edge, selected))
  if (incomingEdges.length || outgoingEdges.length) {
    const chain = button('查看链路图', () => network(selected), 'branch')
    if ((graphMode || flowMode) && engine.nodes.has(selected)) {
      const title = el('div', null, 'rel-title')
      title.append(
        el(
          'h3',
          (graphMode
            ? '相邻节点 · ' + engine.nodes.get(selected).neighbors.size
            : '入边 · ' + incomingEdges.length + '　出边 · ' + outgoingEdges.length) +
            '　关系 · ' +
            (new Set([...incomingEdges, ...outgoingEdges].map(x => x.index)).size)
        ),
        chain
      )
      if (graphMode) title.append(button('新增关系', addEdge, 'plus'))
      list.append(title)
    } else list.append(el('h3', '上下游 · ' + (incomingEdges.length + outgoingEdges.length)), chain)
    if (incomingEdges.length) {
      list.append(el('h3', '入边 · ' + incomingEdges.length))
      incomingEdges.forEach(({ edge, index }) =>
        list.append(relation(edge, selected, index, flowMode))
      )
    }
    if (outgoingEdges.length) {
      list.append(el('h3', '出边 · ' + outgoingEdges.length))
      outgoingEdges.forEach(({ edge, index }) =>
        list.append(relation(edge, selected, index, flowMode))
      )
    }
  } else if (graphMode && engine.nodes.has(selected)) {
    const title = el('div', null, 'rel-title')
    title.append(el('h3', '原图未标注关联关系'), button('新增关系', addEdge, 'plus'))
    list.append(title)
  } else if (node.children?.length) {
    list.append(
      el('h3', memberHeading(node, graphMode) + ' · ' + node.children.length)
    )
    for (const c of node.children) {
      const r = el('div', null, 'rel')
      r.append(chip(c.data.uid), el('span', c.children?.length || '›'))
      list.append(r)
    }
  }
  if (d.sourceText && d.sourceText !== d.note && d.sourceText !== d.text)
    list.append(el('h3', '原图文字'), el('div', d.sourceText))
  icons()
}
const diffKindLabel = {
  added: '新增节点',
  removed: '删除节点',
  title: '标题变化',
  move: '节点移动',
  order: '同级顺序',
  note: '备注变化',
  chapter: '章节引用',
  image: '图片变化',
  shape: '样式变化',
  'edge-added': '新增连线',
  'edge-removed': '删除连线',
  'edge-label': '连线标签',
  reroute: '改道'
}
function clearDiffChanges() {
  diffHighlight = null
  $('all').replaceChildren()
  $('all').hidden = true
  $('diff-summary').replaceChildren()
}
function diffAnchor(report, uid) {
  let node = report.nodes.find(item => item.uid === uid)
  const seen = new Set()
  while (node && !seen.has(node.uid)) {
    seen.add(node.uid)
    if (idx.has(node.uid)) return node.uid
    const parentUid = node.after?.parentUid || node.before?.parentUid
    node = report.nodes.find(item => item.uid === parentUid)
  }
  return doc.root.data.uid
}
function focusDiffChange(change, anchorUid) {
  const uids = new Set()
  const related = new Set()
  if (anchorUid && idx.has(anchorUid)) uids.add(anchorUid)
  for (const uid of [change.from, change.to])
    if (uid && idx.has(uid)) uids.add(uid)
  for (const edge of edges) {
    if (!uids.has(edge.from) && !uids.has(edge.to)) continue
    if (!uids.has(edge.from)) related.add(edge.from)
    if (!uids.has(edge.to)) related.add(edge.to)
  }
  diffHighlight = {
    uids,
    related,
    edge: change.from && change.to
      ? { from: change.from, to: change.to }
      : null
  }
  if (anchorUid && idx.has(anchorUid)) {
    if (graphMode || flowMode) engine?.reveal?.(anchorUid)
    else {
      const node = engine?.renderer?.findNodeByUid(anchorUid)
      if (node && engine.view.scale < 0.78) {
        engine.view.setScale(0.95)
        engine.renderer.moveNodeToCenter(node)
      }
    }
  }
  paint()
}
function showDiffChanges(report) {
  if (!report) return clearDiffChanges()
  setSidebarTab('diff')
  const list = $('all')
  list.replaceChildren()
  list.append(
    el('h3', '版本变化 · ' + report.summary.total),
    el('small', '点击变化高亮对应节点或连线')
  )
  for (const change of report.changes) {
    const row = el('button', null, 'diff-change ' + change.kind)
    const path = change.beforePath || change.afterPath
    const anchorUid = change.uid ? diffAnchor(report, change.uid) : null
    const nodeName = uid => readableDiffNode(uid, id => {
      const item = idx.get(id)
      return item ? label(item.node) : id
    })
    row.append(
      el('strong', (diffKindLabel[change.kind] || change.kind) + ' · ' + change.message),
      el('code', readableDiffCode(change, nodeName)),
      el('span', readableDiffValue(change.before || '（无）', nodeName) + '  → ' +
        readableDiffValue(change.after || '（无）', nodeName)),
      el('small', path ? path.join(' / ') : '关系变化')
    )
    row.onclick = () => {
      document.querySelectorAll('.diff-change.active').forEach(item => item.classList.remove('active'))
      row.classList.add('active')
      focusDiffChange(change, anchorUid)
    }
    list.append(row)
  }
  list.hidden = false
  sidebar.scrollTop = 0
}

function dialog(title, fields, apply) {
  $('caption').textContent = title
  $('fields').replaceChildren()
  for (const [id, caption, value] of fields) {
    const tag = Array.isArray(value)
      ? 'select'
      : ['memo', 'label'].includes(id)
      ? 'textarea'
      : 'input'
    const control = el(tag)
    control.id = id
    const l = el('label', caption)
    l.htmlFor = id
    if (tag === 'select') {
      for (const [name, id] of value) control.add(new Option(name, id))
      control.value = value[0]?.[1] || ''
    } else control.value = value
    if (!['memo', 'label'].includes(id)) control.required = true
    $('fields').append(l, control)
  }
  $('form').onsubmit = safe(e => {
    e.preventDefault()
    const args = fields.map(([id]) => $(id).value)
    $('dialog').close()
    return apply(...args)
  })
  $('dialog').showModal()
  const first = $(fields[0][0])
  first.focus()
  if (first.select) first.select()
}
on('cancel', () => $('dialog').close())
function editNode() {
  if (focus) return toast('聚焦时仅供阅读，请先返回')
  const id = selected,
    d = idx.get(id).node.data
  dialog(
    '编辑节点',
    [
      ['name', '标题', d.text || ''],
      ['memo', '文本备注', d.note || '']
    ],
    (text, note) => {
      if (!text.trim()) return toast('标题不能为空')
      if (text === d.text && note === (d.note || '')) return
      commit(next => {
        const data = indexMap(next).get(id).node.data
        if (data.text !== text) {
          data.text = text.trim()
          delete data.richText
        }
        data.note = note
      })
    }
  )
}
on('edit', editNode)
on('add', () =>
  dialog(
    '添加子节点',
    [
      ['name', '标题', ''],
      ['memo', '备注', '']
    ],
    (text, note) => {
      if (!text.trim()) return
      const uid = fresh()
      commit(next => {
        const n = indexMap(next).get(selected).node
        const child = { data: { text: text.trim(), note, uid }, children: [] }
        ;(n.children ??= []).push(child)
        syncParent(next, child, n)
        collapsed.delete(selected)
        return uid
      })
    }
  )
)
on('duplicate', () => commit(next => duplicate(next, selected)))
function relocate(id, dest) {
  commit(next => {
    moveNode(next, id, dest)
    collapsed.delete(dest)
    return id
  })
}
on('move', () => {
  const child = indexMap({ root: idx.get(selected).node })
  const opts = [...idx.values()]
    .filter(r => !child.has(r.uid))
    .map(r => [r.path.join(' / '), r.uid])
  dialog('移动到其他节点下', [['target', '选择新的父节点', opts]], id =>
    relocate(selected, id)
  )
})
on('photo', () => $('picture').click())
on('remove', () => commit(next => setImage(next, selected, null)))
function preview() {
  if (studyActive || $('thumb').hidden) return
  $('viewer').querySelector('img').src = $('thumb').src
  $('viewer').showModal()
}
on('thumb', preview)
on('viewer', () => $('viewer').close())
$('thumb').onerror = () => {
  toast('图片损坏，请选择本地文件替换')
  $('thumb').hidden = true
}
async function insertImage(file) {
  if (!file || focus) return
  const id = selected,
    current = doc
  if (
    !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(
      file.type
    ) ||
    file.size > 8 * 1024 * 1024
  )
    throw Error('请选择 8 MB 以内的 PNG、JPEG、GIF 或 WebP')
  const url = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(Error('读取失败'))
    reader.readAsDataURL(file)
  })
  const img = new Image()
  img.src = url
  try {
    await img.decode()
  } catch {
    throw Error('图片损坏，未替换原图')
  }
  if (current !== doc || id !== selected)
    throw Error('节点已变化，请重新选择图片')
  commit(next =>
    setImage(next, id, url, {
      width: img.naturalWidth,
      height: img.naturalHeight
    })
  )
}
$('picture').onchange = safe(e => {
  const f = e.target.files[0]
  e.target.value = ''
  return insertImage(f)
})
document.addEventListener(
  'paste',
  safe(e => {
    if (
      e.clipboardData.files.length &&
      !document.querySelector('dialog[open]')
    ) {
      e.preventDefault()
      return insertImage(e.clipboardData.files[0])
    }
  })
)
const fileOptions = {
  types: [{ description: '图迹文件', accept: { 'application/json': ['.smm'] } }]
}
async function loadFile(file, handle) {
  const str = await file.text()
  let raw
  try {
    raw = JSON.parse(str.replace(/^\uFEFF/, ''))
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    showValidation(parseFailure(detail), true)
    toast('校验失败，未打开源文件')
    return
  }
  const report = await inspectMap(raw)
  showValidation(report, !report.ok)
  if (!report.ok) {
    toast('校验失败，未打开源文件。请查看问题列表')
    return
  }
  const compiled = compileGraph(raw)
  if (!compiled.ok) {
    showValidation(compiled.report, true)
    toast('编译失败，未打开源文件。请查看诊断列表')
    return
  }
  const item = prepare(compiled.doc)
  item.upgrade ||= compiled.upgraded
  if (
    item.upgrade &&
    !confirm(
      '旧版文件，缺少 ' +
        item.missing +
        ' 个节点 ID。仅在内存补齐并添加图 ID 和版本，保存时另存副本，原件保持不变。继续？'
    )
  )
    return
  openDoc(
    item,
    file.name,
    handle && !item.upgrade ? new FileSession(handle, str) : null,
    '',
    item.upgrade
  )
  if (item.upgrade) toast('旧图已在内存升级，请另存副本')
}
on('open', async () => {
  if (!ready()) return
  if (!window.showOpenFilePicker) return $('file').click()
  const [handle] = await showOpenFilePicker(fileOptions)
  await loadFile(await handle.getFile(), handle)
})
$('file').onchange = safe(e => {
  const f = e.target.files[0]
  e.target.value = ''
  return f && loadFile(f)
})
function suggest(suffix = '') {
  return (
    (filename || label(doc.root))
      .replace(/\.(smm|json)$/i, '')
      .replace(/[\\/:*?"<>|]/g, '-') +
    suffix +
    '.smm'
  )
}
function download(value, name) {
  const a = el('a')
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' })
  )
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  toast('已请求下载，请确认文件。当前图未写回。')
}
async function save(as = false, copy = false, legacy = false) {
  if (saving) return
  const snapshot = doc
  const source = copy ? prepare(doc, true).doc : doc
  const compiled = compileGraph(source)
  if (!compiled.ok) {
    showValidation(compiled.report, true)
    toast('编译失败，未写入文件')
    return
  }
  const output = compiled.doc
  let target = as ? null : session
  const content = pack(output, legacy)
  const name = suggest(copy ? '-新图' : as || example ? '-副本' : '')
  saving = true
  status()
  try {
    if (!target) {
      if (!window.showSaveFilePicker) return download(content, name)
      const dest = await showSaveFilePicker({
        ...fileOptions,
        suggestedName: name
      })
      if (session && (await dest.isSameEntry(session.handle)))
        throw Error('另存请使用不同的文件名')
      const old = await dest.getFile()
      if (old.size) throw Error('另存只写新文件，请换一个未用过的名称')
      target = new FileSession(dest, '')
    }
    await target.save(JSON.stringify(content, null, 2) + '\n')
    if (!copy && !legacy) {
      session = target
      saved = snapshot
      filename = target.handle.name
      example = ''
      $('mapLink').disabled = legacy
      $('mapLink').title = '为 ' + filename + ' 生成整图或节点链接'
      if (targets.size) exitTargets()
      else clearLink()
      bare = false
      remember()
    }
    toast(
      '已写入 ' + target.handle.name + (copy || legacy ? '，当前图未切换' : '')
    )
  } catch (e) {
    if (e.name !== 'AbortError') toast('保存失败 · ' + e.message)
  } finally {
    saving = false
    status()
  }
}
on('save', () => save())
on('saveAs', () => save(true))
on('fork', () => save(true, true))
on('export', () => download(doc, suggest()))
on('legacy', () => save(true, false, true))
function wikiBindings() {
  const mapId = meta(doc)?.mapId
  if (typeof mapId !== 'string' || !mapId) throw Error('当前导图缺少稳定 mapId')
  return rows(doc).flatMap(({ node, uid }) =>
    (Array.isArray(node.data.wikiRefs) ? node.data.wikiRefs : []).map(ref => ({
      mapId,
      nodeUid: uid,
      ref
    }))
  )
}
on('snapshot', async () => {
  if (!ready()) return
  await saveWikiSnapshot(wikiBindings(), toast)
  $('menu').hidden = true
})
on('impact', async () => {
  if (!doc) return
  const bindings = wikiBindings()
  await showWikiImpact(
    bindings,
    uid => {
      if (!idx.has(uid)) return toast('节点已不在当前导图中：' + uid)
      selected = uid
      showInfo()
      paint()
    },
    toast
  )
  $('menu').hidden = true
})
on('restore', () => {
  if (!ready()) return
  const draft = JSON.parse(localStorage.getItem(draftKey) || 'null')
  if (!draft || draft.expires < Date.now()) return toast('没有 24 小时内的草稿')
  openDoc(
    { ...prepare(draft.doc), bare: draft.bare },
    draft.filename,
    null,
    '',
    true
  )
})
on('newMap', () => {
  if (!ready()) return
  dialog('新建导图', [['name', '根节点标题', '新导图']], text =>
    openDoc(
      prepare({
        root: { data: { uid: fresh(), text }, children: [] },
        layout: 'mindMap'
      }),
      text + '.smm',
      null,
      '',
      true
    )
  )
})
on('more', () => {
  $('menu').hidden = !$('menu').hidden
  $('legacy').hidden = graphMode || !bare
})
document.addEventListener('click', e => {
  if (!e.target.closest('#more')) $('menu').hidden = true
  if (!e.target.closest('#searchbox')) $('hits').hidden = true
})
document.addEventListener('keydown', e => {
  if (!doc || document.querySelector('dialog[open]')) return
  const key = e.key.toLowerCase()
  if (key === 'escape') {
    if (studyActive) {
      e.preventDefault()
      stopStudy()
      return
    }
    $('menu').hidden = true
    $('hits').hidden = true
    $('search').blur()
    if (graphMode && !e.target.matches('input,textarea,select'))
      pick(doc.root.data.uid)
    if (mobile()) sidebar.hidden = true
  }
  if (e.target.matches('input,textarea,select')) return
  if (e.ctrlKey || e.metaKey) {
    if (['s', 'z', 'y'].includes(key)) {
      e.preventDefault()
      if (key === 's') save(e.shiftKey)
      else step(key === 'z' && !e.shiftKey ? -1 : 1)
    }
  } else if (key === '/') {
    e.preventDefault()
    $('search').focus()
  }
})
window.addEventListener('beforeunload', e => {
  if (doc && (dirty() || saving)) {
    e.preventDefault()
    e.returnValue = ''
  }
})
async function sample(name, link = null) {
  if (!ready()) return
  const raw = await publishedRaw(name)
  const report = await inspectMap(raw)
  showValidation(report, !report.ok)
  if (!report.ok) {
    toast('校验失败，未打开登记的导图。请查看问题列表')
    return
  }
  const compiled = compileGraph(raw)
  if (!compiled.ok) {
    showValidation(compiled.report, true)
    toast('编译失败，未打开登记的导图。请查看诊断列表')
    return
  }
  const item = prepare(compiled.doc)
  item.upgrade ||= compiled.upgraded
  openDoc(item, name, null, name, false, link)
}
on('candidate', async () => {
  const files = (await publishedNames()).filter(
    n => !['01-system.smm', '02-route.smm'].includes(n)
  )
  if (!files.length) return toast('暂无候选，可用「打开」选择本地 .smm')
  dialog('打开本机候选文件', [['source', '文件', files.map(f => [f, f])]], sample)
})
for (const [name, caption, icon] of [
  ['01-system.smm', '系统边界', 'branch'],
  ['02-route.smm', '查验路线', 'route'],
  ['03-decision.smm', '流程判断', 'route']
]) {
  const b = button(caption, () => sample(name), icon)
  b.dataset.name = name
  $('samples').append(b)
}
icons()
import { drawNetwork } from './network.ts'
function network(uid) {
  drawNetwork({ uid, idx, edges, navigate })
}
on('network', () => network(selected))
initialMap($('canvas'), sample)
