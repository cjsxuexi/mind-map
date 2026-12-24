/* Standalone offline reader. It intentionally has no fetch, editor, save or AI entry. */
const payload = document.getElementById('reader-package')
const root = document.getElementById('reader-root')
const accessField = document.getElementById('access')

const text = (tag, value, className) => {
  const node = document.createElement(tag)
  if (value != null) node.textContent = value
  if (className) node.className = className
  return node
}

const parse = () => {
  try {
    return JSON.parse(payload?.textContent || '')
  } catch {
    return null
  }
}

async function digest(value) {
  const bytes = new TextEncoder().encode(value)
  const result = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(result), byte =>
    byte.toString(16).padStart(2, '0')
  ).join('')
}

function accessValue() {
  const hash = location.hash.startsWith('#') ? location.hash.slice(1) : location.hash
  const hashValue = new URLSearchParams(hash).get('access')
  return hashValue || new URLSearchParams(location.search).get('access') || ''
}

async function allowed(pkg) {
  const token = accessValue()
  if (!token || !pkg?.manifest?.permissions?.readDigests) return false
  const candidate = await digest(token)
  return pkg.manifest.permissions.readDigests.includes(candidate)
}

function denied() {
  root.replaceChildren(
    text('h1', '无权访问此阅读件'),
    text('p', '请使用获准的阅读凭据打开入口。阅读包未加载导图内容。', 'denied')
  )
  document.title = '无权访问 · 思维导图'
}

function locator(ref) {
  const version = ref.version ? ref.repo + '@' + ref.version + ' ' : ''
  return version + '[[' + ref.path + '#' + ref.heading + ']]'
}

async function copy(value, button) {
  let copied = false
  try {
    await navigator.clipboard.writeText(value)
    copied = true
  } catch {
    const field = document.createElement('textarea')
    field.value = value
    field.setAttribute('readonly', '')
    field.style.position = 'fixed'
    field.style.opacity = '0'
    document.body.append(field)
    field.select()
    copied = document.execCommand('copy')
    field.remove()
  }
  if (copied) {
    document.body.dataset.copied = value
    const old = button.textContent
    button.textContent = '已复制'
    setTimeout(() => (button.textContent = old), 1400)
  }
}

function allDetails() {
  return [...document.querySelectorAll('#tree details')]
}

function render(pkg) {
  const map = pkg.map
  const meta = map.root.data.mmMeta || {}
  document.title = pkg.manifest.title + ' · 思维导图'
  document.getElementById('title').textContent = pkg.manifest.title
  document.getElementById('version').textContent =
    '版本 ' + pkg.manifest.mapVersion + ' · 来源提交 ' + pkg.manifest.sourceCommit
  document.getElementById('provenance').textContent =
    pkg.manifest.provenance.length
      ? '已保留 ' + pkg.manifest.provenance.length + ' 条 Wiki 出处'
      : '未包含 Wiki 出处'

  const search = document.getElementById('search')
  const tree = document.getElementById('tree')
  const roots = [map.root, ...(map.root.data.freeNodeTrees || [])]

  const matches = (node, query) => {
    if (!query) return true
    const data = node.data || {}
    return [data.text, data.uid, data.note]
      .filter(value => typeof value === 'string')
      .some(value => value.toLowerCase().includes(query))
  }

  const renderNode = (node, query) => {
    const data = node.data || {}
    const children = (node.children || [])
      .map(child => renderNode(child, query))
      .filter(Boolean)
    if (query && !matches(node, query) && !children.length) return null
    const details = document.createElement('details')
    details.open = !!query || data.expand !== false
    details.dataset.uid = data.uid || ''
    const summary = document.createElement('summary')
    summary.append(
      text('span', data.text || '未命名节点', 'node-title'),
      text('code', data.uid || '', 'uid')
    )
    details.append(summary)
    const body = text('div', null, 'node-body')
    if (data.note) body.append(text('p', data.note, 'note'))
    if (data.image) {
      const image = document.createElement('img')
      image.alt = '节点配图'
      image.src = map.root.data.imgMap?.[data.image] || ''
      if (image.src) body.append(image)
    }
    if (Array.isArray(data.wikiRefs) && data.wikiRefs.length) {
      const refs = text('div', null, 'refs')
      refs.append(text('strong', 'Wiki 出处'))
      for (const ref of data.wikiRefs) {
        const button = text('button', locator(ref), 'chapter')
        button.type = 'button'
        button.title = '复制章节定位'
        button.onclick = () => copy(locator(ref), button)
        refs.append(button)
      }
      body.append(refs)
    }
    if (body.childNodes.length) details.append(body)
    if (children.length) {
      const list = document.createElement('ul')
      children.forEach(child => {
        const item = document.createElement('li')
        item.append(child)
        list.append(item)
      })
      details.append(list)
    }
    return details
  }

  const draw = () => {
    const query = search.value.trim().toLowerCase()
    tree.replaceChildren()
    roots.forEach(node => {
      const rendered = renderNode(node, query)
      if (rendered) {
        const item = document.createElement('li')
        item.append(rendered)
        tree.append(item)
      }
    })
    document.getElementById('matches').textContent = query
      ? '筛选结果 ' + tree.querySelectorAll('details').length + ' 个节点'
      : '只读阅读件'
  }
  search.oninput = draw
  document.getElementById('expand').onclick = () => allDetails().forEach(item => (item.open = true))
  document.getElementById('collapse').onclick = () => allDetails().forEach(item => (item.open = false))
  draw()
}

;(async () => {
  const pkg = parse()
  if (!pkg || !(await allowed(pkg))) return denied()
  render(pkg)
})()
