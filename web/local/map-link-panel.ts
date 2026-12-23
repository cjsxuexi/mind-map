import type { NodeIndex } from './layout.ts'
import { button, element, modal } from './wiki-panel.ts'
import { isTarget, markdownLink } from './map-link.ts'
import { parseLink, wikiURI } from './map-uri.ts'
import type { MapLink } from './map-uri.ts'

export async function initialMap(
  canvas: HTMLElement,
  open: (file: string, link: MapLink) => Promise<void>
) {
  try {
    const link = parseLink(new URL(location.href))
    await open(link.file, link)
  } catch (error) {
    const message = element('div', '', 'link-error')
    message.setAttribute('role', 'alert')
    message.append(
      element('strong', '无法打开导图'),
      element('p', error instanceof Error ? error.message : '请检查本机服务'),
      element('small', '请核对链接或从顶部选择其他导图')
    )
    canvas.replaceChildren(message)
  }
}

type Options = {
  file: string
  mapId: string
  title: string
  idx: NodeIndex
  graph: boolean
  selected: string
  targets: Set<string>
  toast: (text: string) => void
}

export function mapLinkDialog({
  file,
  mapId,
  title,
  idx,
  graph,
  selected,
  targets,
  toast
}: Options) {
  const { dialog, notify } = modal('生成 Wiki 链接')
  dialog.classList.add('map-link-dialog')
  const rows = [...idx.values()].filter(row => isTarget(row, graph))
  const ids = new Set(
    targets.size
      ? targets
      : rows.some(r => r.uid === selected)
      ? [selected]
      : []
  )
  const status = element('strong')
  const search = element('input')
  search.placeholder = '搜索节点名、完整路径或 UID'
  search.type = 'search'
  search.setAttribute('aria-label', search.placeholder)
  const choices = element('div', '', 'map-choices')
  const preview = element('textarea')
  preview.readOnly = true
  preview.setAttribute('aria-label', 'Markdown 链接')
  const target = () => ({ file, mapId, ids: [...ids] })
  const name = (id: string) => idx.get(id)!.path.at(-1)!
  const refresh = () => {
    status.textContent = ids.size ? '已选 ' + ids.size + ' 个节点' : '整张图'
    const labels = [...ids].slice(0, 3).map(name).join('、')
    const caption =
      title +
      (ids.size
        ? ' · ' + labels + (ids.size > 3 ? ' 等 ' + ids.size + ' 个节点' : '')
        : '')
    preview.value = markdownLink(target(), caption)
  }
  const render = () => {
    const q = search.value.trim().toLowerCase()
    choices.replaceChildren()
    const ordered = [...rows].sort(
      (a, b) => Number(ids.has(b.uid)) - Number(ids.has(a.uid))
    )
    for (const { uid, path } of ordered) {
      const detail = path.join(' / ') + ' · ' + uid
      if (!detail.toLowerCase().includes(q)) continue
      const check = element('input')
      check.type = 'checkbox'
      check.value = uid
      check.checked = ids.has(uid)
      check.onchange = () => {
        if (check.checked) ids.add(uid)
        else ids.delete(uid)
        refresh()
      }
      const row = element('label')
      const info = element('span', name(uid))
      info.append(element('small', detail))
      row.append(check, info)
      choices.append(row)
    }
    if (!choices.childElementCount)
      choices.append(element('p', '没有匹配的节点'))
  }
  const copy = async (markdown: boolean) => {
    const value = markdown ? preview.value : wikiURI(target())
    try {
      await navigator.clipboard.writeText(value)
      dialog.close()
      toast(markdown ? '已复制 Markdown 链接，可粘贴到 Wiki' : '已复制导图链接')
    } catch {
      window.prompt('请手动复制链接', value)
    }
  }
  const all = button(
    '改为整图',
    () => {
      ids.clear()
      search.value = ''
      render()
      refresh()
    },
    notify
  )
  const summary = element('div', '', 'map-summary')
  summary.append(status, all)
  const actions = element('div', '', 'end')
  const primary = button('复制 Markdown', () => copy(true), notify)
  primary.className = 'primary'
  actions.append(
    button('复制链接', () => copy(false), notify),
    primary
  )
  dialog.append(
    element('small', file + ' · 勾选一个或多个节点，不勾选则打开整图。'),
    summary,
    search,
    choices,
    preview,
    element(
      'small',
      '链接不含服务地址。在 Obsidian 中使用前，需在本机注册 wiki-smm 协议。'
    ),
    actions
  )
  search.oninput = render
  render()
  refresh()
  search.focus()
}

export function showTargets(
  container: HTMLElement,
  ids: Set<string>,
  idx: NodeIndex,
  go: (uid: string) => void,
  exit: () => void
) {
  container.replaceChildren()
  container.hidden = !ids.size
  if (!ids.size) return
  const list = element('div', '', 'target-list')
  for (const id of ids) {
    const row = idx.get(id)!
    const b = element('button', row.path.at(-1))
    b.title = row.path.join(' / ') + ' · ' + id
    b.dataset.target = id
    b.onclick = () => go(id)
    list.append(b)
  }
  const close = element('button', '退出定位')
  close.onclick = exit
  container.append(element('strong', 'Wiki 定位 · ' + ids.size), list, close)
}

export function updateTargets(container: HTMLElement, id: string) {
  for (const b of container.querySelectorAll<HTMLButtonElement>(
    '[data-target]'
  )) {
    const active = b.dataset.target === id
    b.classList.toggle('active', active)
    b.setAttribute('aria-pressed', String(active))
  }
}
