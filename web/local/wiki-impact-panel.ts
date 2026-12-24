import type { ImpactItem, WikiBinding } from './wiki-impact.ts'

type Notify = (message: string) => void
type SelectNode = (uid: string) => void

const labels: Record<ImpactItem['status'], string> = {
  changed: '正文变化',
  renamed: '标题改名',
  ambiguous: '标题多义',
  deleted: '章节删除',
  unauthorized: '无权限或未配置',
  'no-baseline': '无基线'
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = '',
  cls = ''
) {
  const node = document.createElement(tag)
  node.textContent = text
  node.className = cls
  return node
}

async function request<T>(action: string, body: Record<string, unknown>) {
  let response: Response
  try {
    response = await fetch('./wiki', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Mind-Map': 'wiki' },
      body: JSON.stringify({ action, ...body }),
      signal: AbortSignal.timeout(8000)
    })
  } catch {
    throw Error('本机 Wiki 服务离线或超时')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok || !data)
    throw Error(data?.error || '本机 Wiki 服务不可用')
  return data as T
}

function dialog(title: string, notify: Notify) {
  const node = element('dialog', '', 'wiki-dialog wiki-impact')
  const head = element('div', '', 'dialog-head')
  head.append(element('strong', title))
  const close = element('button', '关闭')
  close.onclick = () => node.close()
  head.append(close)
  const message = element('div', '', 'wiki-message')
  message.setAttribute('role', 'status')
  node.append(head, message)
  node.onclose = () => node.remove()
  document.body.append(node)
  node.showModal()
  return { node, message, notify: (text: string) => { message.textContent = text }, external: notify }
}

export async function saveWikiSnapshot(bindings: WikiBinding[], notify: Notify) {
  if (!bindings.length) throw Error('当前导图没有 Wiki 引用')
  const result = await request<{ saved: number }>('snapshot', { bindings })
  notify('已保存 ' + result.saved + ' 个 Wiki 章节快照')
}

function nodeButtons(
  parent: HTMLElement,
  item: ImpactItem,
  pending: Set<string>,
  select: SelectNode
) {
  const list = element('div', '', 'impact-uids')
  for (const uid of item.nodeUids) {
    const button = element('button', uid)
    button.title = pending.has(uid) ? '定位节点并标记为已复核' : '定位节点'
    button.onclick = () => select(uid)
    if (pending.has(uid)) button.dataset.pending = 'true'
    list.append(button)
  }
  parent.append(element('small', '受影响节点 UID'), list)
}

export async function showWikiImpact(
  bindings: WikiBinding[],
  select: SelectNode,
  notify: Notify
) {
  const view = dialog('Wiki 更新影响', notify)
  view.notify('正在比较 Wiki 快照…')
  const render = (items: ImpactItem[]) => {
    view.node.querySelectorAll('.impact-body').forEach(node => node.remove())
    const body = element('div', '', 'impact-body')
    if (!items.length) {
      body.append(element('p', '没有发现需要复核的章节'))
      view.node.append(body)
      view.notify('')
      return
    }
    body.append(element('p', '共 ' + items.length + ' 个章节需要复核，正文不会显示在清单中。'))
    for (const item of items) {
      const card = element('section', '', 'impact-card')
      const title = element('strong', labels[item.status] + ' · ' + item.ref.heading)
      const location = element(
        'small',
        item.ref.repo + (item.ref.version ? '@' + item.ref.version : '') +
          ' / ' + item.ref.path + ' · 基线第 ' + item.baselineLine + ' 行'
      )
      card.append(title, location)
      if (item.currentHeading)
        card.append(element('small', '当前标题：' + item.currentHeading))
      nodeButtons(card, item, new Set(item.pendingNodeUids), select)
      if (item.pendingNodeUids.length) {
        const actions = element('div', '', 'impact-actions')
        for (const uid of item.pendingNodeUids) {
          const review = element('button', '标记 ' + uid + ' 已复核')
          review.onclick = async () => {
            review.disabled = true
            try {
              await request('review', { mapId: item.mapId, nodeUid: uid, ref: item.ref })
              await refresh()
            } catch (error) {
              view.notify(error instanceof Error ? error.message : '复核失败')
              review.disabled = false
            }
          }
          actions.append(review)
        }
        card.append(actions)
      } else {
        card.append(element('small', '该章节的节点均已复核，请确认图和引用后重新记录快照。'))
      }
      body.append(card)
    }
    view.node.append(body)
    view.notify('')
  }
  const refresh = async () => {
    const result = await request<{ items: ImpactItem[] }>('impact', { bindings })
    render(result.items)
  }
  try {
    await refresh()
  } catch (error) {
    view.notify(error instanceof Error ? error.message : 'Wiki 影响检查失败')
  }
}
