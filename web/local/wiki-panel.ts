import { address, locator, readRef, sameRef } from './wiki-ref.ts'
import type { Catalog, WikiRef } from './wiki-ref.ts'
import { readerLink } from './map-link.ts'

type Notify = (message: string) => void
type Save = (refs: unknown[]) => void

async function request<T>(
  action: 'index' | 'read' | 'check' | 'obsidian',
  ref?: WikiRef
): Promise<T> {
  let response: Response
  try {
    response = await fetch('./wiki', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Mind-Map': 'wiki' },
      body: JSON.stringify({ action, ref }),
      signal: AbortSignal.timeout(8000)
    })
  } catch {
    throw Error('本机 Wiki 服务离线或超时，可复制章节定位信息')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok || !data)
    throw Error(data?.error || '本机 Wiki 服务不可用，可复制章节定位信息')
  return data
}

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = '',
  cls = ''
) {
  const node = document.createElement(tag)
  node.textContent = text
  node.className = cls
  return node
}

export function button(
  text: string,
  fn: () => void | Promise<void>,
  notify: Notify,
  title = text
) {
  const btn = element('button', text)
  btn.title = title
  btn.onclick = async () => {
    btn.disabled = true
    try {
      await fn()
    } catch (e) {
      notify(e instanceof Error ? e.message : '操作失败')
    } finally {
      btn.disabled = false
    }
  }
  return btn
}

export function modal(title: string) {
  const dialog = element('dialog', '', 'wiki-dialog')
  const header = element('div', '', 'dialog-head')
  const message = element('div', '', 'wiki-message')
  message.setAttribute('role', 'status')
  const notify = (text: string) => {
    message.textContent = text
  }
  header.append(
    element('strong', title),
    button('关闭', () => dialog.close(), notify)
  )
  dialog.append(header, message)
  dialog.onclose = () => dialog.remove()
  document.body.append(dialog)
  dialog.showModal()
  return { dialog, notify }
}

// Rebuild local map links from validated fields. Discard all other URLs,
// document attributes and embedded content.
function article(html: string) {
  const template = element('template')
  template.innerHTML = html
  for (const node of template.content.querySelectorAll('*')) {
    if (node.tagName === 'A') {
      const href = readerLink(node.getAttribute('href') || '')
      if (href) {
        const link = element('a', node.textContent || '打开导图')
        link.href = href
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        node.replaceWith(link)
        continue
      }
    }
    if (
      !/^(H[1-6]|P|BLOCKQUOTE|PRE|CODE|STRONG|EM|S|OL|UL|LI|HR|BR|TABLE|THEAD|TBODY|TR|TH|TD)$/.test(
        node.tagName
      )
    ) {
      node.replaceWith(node.textContent || '')
    } else {
      for (const attr of Array.from(node.attributes))
        node.removeAttribute(attr.name)
    }
  }
  const body = element('article')
  body.append(template.content)
  return body
}

async function read(ref: WikiRef) {
  const { dialog, notify } = modal('Wiki 原文')
  notify('正在核对章节…')
  try {
    const { html, line } = await request<{ html: string; line: number }>(
      'read',
      ref
    )
    if (!dialog.open) return
    notify('')
    dialog.append(
      element('small', address(ref) + ' · 第 ' + line + ' 行'),
      article(html)
    )
  } catch (e) {
    notify(e instanceof Error ? e.message : '章节读取失败')
  }
}

async function choose(refs: unknown[], existing: WikiRef[], save: Save) {
  const { dialog, notify } = modal('引用 Wiki 章节')
  dialog.classList.add('wiki-picker')
  const search = element('input')
  search.type = 'search'
  search.placeholder = '搜索完整标题或文件路径'
  search.setAttribute('aria-label', search.placeholder)
  const results = element('div', '', 'wiki-results')
  dialog.append(search, results)
  search.focus()
  notify('正在读取标题索引…')
  try {
    const { chapters, problems } = await request<Catalog>('index')
    if (!dialog.open) return
    notify(problems.join(' · '))
    const render = () => {
      const query = search.value.trim().toLowerCase()
      results.replaceChildren()
      for (const chapter of chapters) {
        const path = address(chapter) + ' · 第 ' + chapter.line + ' 行'
        if (!(chapter.heading + ' ' + path).toLowerCase().includes(query))
          continue
        let ref: WikiRef
        try {
          ref = readRef(chapter)
        } catch {
          results.append(element('small', path + ' · 标题格式不支持'))
          continue
        }
        const reason = chapter.duplicate
          ? '重复标题'
          : existing.some(item => sameRef(item, ref))
          ? '已引用'
          : ''
        const add = button(
          '',
          async () => {
            await request('check', ref)
            if (!dialog.open) return
            save([...refs, ref])
            dialog.close()
          },
          notify,
          path
        )
        add.disabled = !!reason
        add.append(
          element('strong', chapter.heading + (reason ? ' · ' + reason : '')),
          element('small', path)
        )
        results.append(add)
      }
      if (!results.childElementCount)
        results.append(element('p', '没有匹配的可用章节'))
    }
    search.oninput = render
    render()
  } catch (e) {
    notify(e instanceof Error ? e.message : '标题索引不可用')
  }
}

async function copy(ref: WikiRef, notify: Notify) {
  const text = locator(ref)
  try {
    await navigator.clipboard.writeText(text)
    notify('已复制 Wiki 章节定位信息')
  } catch {
    window.prompt('请手动复制章节定位信息', text)
  }
}

export function showWiki(
  container: HTMLElement,
  raw: unknown,
  readonly: boolean,
  notify: Notify,
  save: Save
) {
  container.replaceChildren()
  if (raw !== undefined && !Array.isArray(raw)) {
    container.append(element('small', 'Wiki 引用列表无效，已保留原数据'))
    return
  }
  const refs: unknown[] = raw ?? []
  const existing: WikiRef[] = []
  const header = element('div', '', 'wiki-header')
  header.append(
    element('h3', 'Wiki 章节' + (refs.length ? ' · ' + refs.length : ''))
  )
  if (!readonly)
    header.append(
      button(
        '＋ 引用章节',
        () => choose(refs, existing, save),
        notify,
        '引用 Wiki 章节'
      )
    )
  container.append(header)
  refs.forEach((item, i) => {
    const card = element('div', '', 'wiki-card')
    const actions = element('div', '', 'wiki-actions')
    try {
      const ref = readRef(item)
      existing.push(ref)
      const open = button(
        ref.heading,
        () => read(ref),
        notify,
        '阅读原文 · ' + address(ref)
      )
      open.dataset.icon = 'book'
      open.className = 'wiki-open'
      const parts = ref.path.split('/')
      const short =
        parts.length > 2 ? parts[0] + '/…/' + parts.at(-1) : ref.path
      const path = element(
        'small',
        (ref.version ? ref.version + ' · ' : '') + short
      )
      path.title = address(ref)
      card.append(open, path)
      actions.append(
        button(
          'Obsidian',
          async () => {
            const { uri } = await request<{ uri: string }>('obsidian', ref)
            if (card.isConnected && uri.startsWith('obsidian://open?'))
              location.assign(uri)
          },
          notify,
          '在 Obsidian 中打开章节'
        ),
        button('复制', () => copy(ref, notify), notify, '复制章节双链')
      )
    } catch {
      card.append(
        element('small', '第 ' + (i + 1) + ' 条引用无效，已保留原数据')
      )
    }
    if (!readonly)
      actions.append(
        button(
          '移除',
          () => save(refs.filter((_, j) => i !== j)),
          notify,
          '移除此引用，可撤销'
        )
      )
    card.append(actions)
    container.append(card)
  })
}
