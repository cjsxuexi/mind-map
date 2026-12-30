import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createServer } from 'node:http'
import { headings, serveWiki, wikiRequest } from './wiki-server.ts'
import { readRef, locator } from './wiki-ref.ts'
import { mapFiles } from './local-files.ts'
import { prepare, pack, moveNode, indexMap } from './model.mjs'
import {
  checkPublished,
  markdownLink,
  readerLink,
  resolveTargets
} from './map-link.ts'
import { parseLink, resolveWikiURI, wikiTarget, wikiURI } from './map-uri.ts'

const origin = 'http://127.0.0.1:18089'
const target = { file: '图 A+B.smm', mapId: 'x?#', ids: ['中文 & +', 'a,b'] }

test('only registered files with the same saved data can generate a link', async t => {
  const { doc } = prepare({ data: { uid: 'x', text: '入口' } })
  const paths = []
  t.mock.method(globalThis, 'fetch', async path => {
    paths.push(path)
    return Response.json(path === './maps' ? [target.file] : doc)
  })
  await assert.rejects(checkPublished('private.smm', doc), /未登记/)
  assert.deepEqual(paths, ['./maps'])
  await checkPublished(target.file, doc)
  assert.equal(paths.at(-1), './maps/' + encodeURIComponent(target.file))
  const copy = structuredClone(doc)
  copy.root.data.text = '副本'
  await assert.rejects(checkPublished(target.file, copy), /同名导图不一致/)
})

test('whole map, single and multiple UIDs survive Markdown and URL encoding', t => {
  const { write, call } = fixture(t)
  for (const ids of [[], target.ids.slice(0, 1), target.ids]) {
    const link = { ...target, ids }
    const uri = wikiURI(link)
    assert.ok(uri.startsWith('wiki-smm://open?map='))
    assert.deepEqual(wikiTarget(uri), link)
    const local = resolveWikiURI(uri, origin)
    const remote = resolveWikiURI(uri, 'https://maps.example.org/team/mind-map')
    assert.equal(new URL(remote).pathname, '/team/mind-map/')
    for (const url of [local, remote]) {
      assert.deepEqual(parseLink(new URL(url)), link)
      assert.equal(readerLink(uri), new URL(url).search)
      assert.equal(new URL(readerLink(uri), url).href, url)
    }
    assert.equal(readerLink(local), readerLink(uri))
    const md = markdownLink(link, '站点[1] (A)\n测试')
    write(ref.path, '## ' + ref.heading + '\n' + md)
    const { html } = call('read')
    assert.ok(html.includes(uri.replaceAll('&', '&amp;')))
    assert.doesNotMatch(html, /https?:|127\.0\.0\.1|18089/)
    assert.match(html, /站点\[1\] \(A\) 测试/)
  }
  assert.equal(parseLink(new URL(origin + '/?map=route')).file, '02-route.smm')
  assert.equal(parseLink(new URL(origin)).file, '01-system.smm')
})

test('the protocol requires an explicit map and ID and cannot override the configured origin', () => {
  const uri = wikiURI(target)
  for (const bad of [
    'wiki-smm://open?map=x.smm',
    'wiki-smm://open?mapId=x',
    'wiki-smm://open?map=route&mapId=route',
    'wiki-smm://open?map=..%2Fx.smm&mapId=x',
    uri.replace('open', 'open@elsewhere'),
    uri.replace('open', 'open:444'),
    uri.replace('open', 'open/../'),
    uri + '&mapId=other',
    uri + '&uid=',
    uri + '&uid=%0dtest',
    uri + '&url=https://example.org',
    uri + '#fragment'
  ]) {
    assert.equal(readerLink(bad), undefined)
    assert.throws(() => resolveWikiURI(bad, origin))
  }
  for (const base of [
    undefined,
    'file:///dir',
    'javascript:alert(1)',
    'https://me:pw@host',
    origin + '?map=x.smm',
    origin + '#test'
  ]) {
    assert.throws(() => resolveWikiURI(uri, base))
  }
})

test('bad aliases, partial addresses and links to other services stay inert', () => {
  for (const q of [
    'map=',
    'map=../test.smm',
    'map=C%3A%5Ca.smm',
    'map=a.smm&map=b.smm',
    'uid=x',
    'mapId=x',
    'map=a.smm&mapId=x&uid='
  ]) {
    const url = new URL(origin + '/?' + q)
    assert.throws(() => parseLink(url))
    assert.equal(readerLink(url.href), undefined)
  }
  for (const other of [
    'https://example.org',
    'http://localhost:1234/editor',
    'http://localhost@other.example',
    'javascript:',
    'file://'
  ]) {
    assert.equal(readerLink(other + '/?map=route&mapId=x'), undefined)
  }
})

test('move, rename, duplicate display names and folded paths resolve by exact IDs only', () => {
  const { doc } = prepare({
    data: { uid: 'r' },
    children: [
      {
        data: { uid: 'a', text: '同名', expand: false },
        children: [{ data: { uid: 'x', text: '同名' } }]
      },
      { data: { uid: 'b', text: '同名', expand: false } }
    ]
  })
  const link = { ...target, ids: ['x', 'a'] }
  const resolve = request =>
    resolveTargets(request, target.mapId, indexMap(doc), false)
  assert.deepEqual(resolve(link), new Set(['a', 'r']))
  moveNode(doc, 'x', 'b')
  indexMap(doc).get('x').node.data.text = '改名'
  assert.deepEqual(resolve(link), new Set(['b', 'r']))
  assert.throws(() => resolve({ ...link, mapId: 'replaced' }), /ID 不一致/)
  assert.throws(
    () => resolve({ ...link, ids: ['x', 'unknown'] }),
    /目标节点不存在/
  )
  assert.equal(indexMap(doc).get('b').node.data.expand, false)
})

const ref = { repo: 'wiki', path: '甲 + A/记录.md', heading: '怎样 复现？' }
const text =
  '# 入口\n前一节\n## 怎样 复现？\n原文\n### 子节\n更多\n## 结束\n下一节'
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(import.meta.dirname, '.wiki-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const write = (file, body) => {
    const full = path.join(dir, file)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, body)
  }
  const source = {
    repo: ref.repo,
    root: dir,
    files: [ref.path],
    vault: '测试 + 库'
  }
  write(ref.path, text)
  return {
    dir,
    write,
    source,
    call: (action, target = ref) =>
      wikiRequest([source], { action, ref: target })
  }
}

test('indices omit YAML, HTML comments, nested quotes, indented and fenced code', () => {
  const input = [
    '---',
    '# private',
    '---',
    '<!--',
    '# ignored',
    '-->',
    '## 标题 ##',
    '```js',
    '## 标题',
    '```',
    '~~~',
    '### 示例',
    '~~~',
    '',
    '    # example',
    '> # quote',
    '',
    '内容',
    '----'
  ].join('\n')
  assert.deepEqual(headings(input), [
    { heading: '标题', line: 7, level: 2 },
    { heading: '内容', line: 18, level: 2 }
  ])
})

test('index keeps raw Markdown headings while the reader still renders inline markup', t => {
  const { write, call } = fixture(t)
  const heading = '**入口** · `api` 与 [文档](./guide.md)'
  write(ref.path, [
    '# 目录',
    '## ' + heading + ' ##',
    '正文 **强调** 和 `code`',
    '',
    '下一节',
    '------'
  ].join('\r\n'))
  assert.deepEqual(
    call('index').chapters.map(row => [row.heading, row.line]),
    [['目录', 1], [heading, 2], ['下一节', 5]]
  )
  const { html, line } = call('read', { ...ref, heading })
  assert.equal(line, 2)
  assert.match(html, /<strong>强调<\/strong> 和 <code>code<\/code>/)
  assert.doesNotMatch(html, /下一节/)
})

test('same filename in two domains, section boundary, Chinese spaces and encoded URI', t => {
  const { source, write, call } = fixture(t)
  const other = '乙/记录.md'
  source.files.push(other)
  write(other, text.replace('原文', '其他正文'))
  const index = call('index')
  assert.equal(index.chapters.length, 8)
  assert.doesNotMatch(JSON.stringify(index), /原文|其他正文|测试 \+ 库/)
  const { html, line } = call('read')
  assert.equal(line, 3)
  assert.match(html, /原文[\s\S]*更多/)
  assert.doesNotMatch(html, /前一节|下一节|其他正文/)
  assert.match(call('read', { ...ref, path: other }).html, /其他正文/)
  assert.deepEqual(call('check'), { line: 3 })
  const { uri } = call('obsidian')
  assert.match(uri, /%20%2B%20/)
  const url = new URL(uri)
  assert.equal(url.searchParams.get('vault'), source.vault)
  assert.equal(url.searchParams.get('file'), ref.path + '#' + ref.heading)
  assert.equal(locator(ref), '[[甲 + A/记录.md#怎样 复现？]]')
  delete source.vault
  assert.throws(() => call('obsidian'), /未配置 Obsidian/)
  assert.throws(() => wikiRequest(undefined, { action: 'read', ref }), /未配置/)
})

test('check again on click, block duplicate and renamed titles, missing files and revoked access', t => {
  const { call, write, source, dir } = fixture(t)
  assert.equal(call('index').problems.length, 0)
  write(ref.path, text + '\n### ' + ref.heading)
  assert.equal(call('index').chapters.filter(c => c.duplicate).length, 2)
  for (const action of ['check', 'read', 'obsidian'])
    assert.throws(() => call(action), /重复标题/)
  write(ref.path, text.replace(ref.heading, ref.heading + '1'))
  assert.throws(() => call('read'), /章节不存在/)
  fs.renameSync(path.join(dir, ref.path), path.join(dir, 'renamed.md'))
  assert.throws(() => call('read'), /文件不存在/)
  source.files = []
  assert.throws(() => call('read'), /未授权/)
  assert.deepEqual(call('index'), { chapters: [], problems: [] })
})

test('do not disclose content or absolute paths on denied file read', t => {
  const { call, dir } = fixture(t)
  t.mock.method(fs, 'readFileSync', () => {
    throw Object.assign(Error(dir + ' 原文'), { code: 'EACCES' })
  })
  const index = call('index')
  assert.deepEqual(index.chapters, [])
  assert.match(index.problems[0], /访问权限/)
  assert.doesNotMatch(index.problems[0], /原文|wiki-test/)
  assert.throws(() => call('read'), /访问权限/)
  assert.throws(() => call('obsidian'), /访问权限/)
})

test('reject traversal, ADS, arbitrary hosts, links outside root and unspecified revisions', t => {
  const { source, call, dir, write } = fixture(t)
  for (const path of [
    'D:/file.md',
    '/path.md',
    '..\\file.md',
    '../file.md',
    'file:secret.md',
    '.git/file.md',
    'x.md/y.txt',
    'a#b.md',
    'NUL.md'
  ])
    assert.throws(() => readRef({ ...ref, path }))
  assert.throws(() => call('read', { ...ref, repo: 'unknown' }), /未配置/)
  assert.throws(() => call('read', { ...ref, version: 'missing' }), /指定版本/)
  assert.throws(() => call('read', { ...ref, version: '' }))
  write('hidden.md', '## 标题')
  const sub = path.join(dir, 'allowed')
  fs.mkdirSync(sub)
  fs.symlinkSync(dir, path.join(sub, 'redirect'), 'junction')
  source.root = sub
  source.files = ['redirect/hidden.md']
  assert.throws(
    () => call('read', { ...ref, path: source.files[0], heading: '标题' }),
    /重定向/
  )
})

test('named review versions have independent roots and cannot fall back to current', t => {
  const { source } = fixture(t)
  const snapshot = fixture(t)
  snapshot.write(ref.path, text.replace('原文', '旧版本'))
  snapshot.source.version = 'review1'
  const pinned = { ...ref, version: 'review1' }
  const result = wikiRequest([source, snapshot.source], {
    action: 'read',
    ref: pinned
  })
  assert.match(result.html, /旧版本/)
  assert.match(locator(pinned), /^wiki@review1 /)
  assert.throws(
    () => wikiRequest([source, source], { action: 'index' }),
    /多个根目录/
  )
})

test('move and reopen after changing local root preserve references, URLs, UID, notes and attachments', t => {
  const a = fixture(t),
    b = fixture(t)
  const data = {
    uid: 'x',
    text: 'x',
    note: '备注',
    image: 'img',
    hyperlink: 'https://example.org',
    wikiRefs: [
      { ...ref, extra: true },
      { ...ref, heading: '子节' }
    ]
  }
  const root = {
    data: { uid: 'root', imgMap: { img: 'bytes' } },
    children: [{ data }, { data: { uid: 'new' } }]
  }
  const { doc } = prepare({ root })
  moveNode(doc, 'x', 'new')
  const reopened = prepare(JSON.parse(JSON.stringify(pack(doc)))).doc
  const item = indexMap(reopened).get('x')
  assert.deepEqual(item.node.data, data)
  assert.equal(item.parent.data.uid, 'new')
  assert.equal(reopened.root.data.imgMap.img, 'bytes')
  for (const target of data.wikiRefs)
    assert.deepEqual(a.call('read', target), b.call('read', target))
  assert.ok(!JSON.stringify(reopened).includes('wiki-test-'))
})

test('rendered text has no active HTML, external links or embedded images', t => {
  const { call, write } = fixture(t)
  write(
    ref.path,
    text +
      '\n## 安全\n<script>bad()</script>\n\n[外链](https://example.org) ![图](https://example.org/p)'
  )
  const { html } = call('read', { ...ref, heading: '安全' })
  assert.doesNotMatch(html, /<script|<a |<img|https:\/\//)
  assert.match(html, /外链/)
})

test('only configured SMM aliases and candidate names appear in the map list', t => {
  const { dir, write } = fixture(t)
  const file = path.join(dir, 'domain', 'file.smm')
  write('.run/maps/01-system.smm', 'stale')
  write('.run/maps/candidate.smm', 'candidate')
  write('.run/maps/ignore.md', 'hidden')
  write('.run/local.json', JSON.stringify({ maps: { '01-system.smm': file } }))
  const maps = mapFiles(dir)
  assert.equal(maps.get('01-system.smm'), file)
  assert.equal(maps.size, 2)
  assert.ok(maps.has('candidate.smm'))
})

test('a Wiki move changes only the root for both sections and registered SMM aliases', t => {
  const a = fixture(t)
  const b = fixture(t)
  const rel = '_smm/TC+DG/图 A+B.smm'
  a.write('.run/maps/' + target.file, 'stale')
  const register = (sources, file = rel) => {
    a.write(
      '.run/local.json',
      JSON.stringify({
        maps: { [target.file]: { repo: ref.repo, path: file } },
        wiki: sources
      })
    )
    return mapFiles(a.dir).get(target.file)
  }
  const uri = wikiURI(target)
  for (const { source, write, dir } of [a, b]) {
    write(rel, dir)
    write(ref.path, '## ' + ref.heading + '\n' + markdownLink(target, '入口'))
    assert.equal(fs.readFileSync(register([source]), 'utf8'), dir)
    assert.ok(
      wikiRequest([source], { action: 'read', ref }).html.includes(
        uri.replaceAll('&', '&amp;')
      )
    )
  }
  assert.throws(() => register([]))
  assert.throws(() => register([a.source, b.source]))
  assert.throws(() => register([{ ...a.source, version: 'old' }]))
  for (const file of ['../x.smm', 'D:/x.smm', 'a.md', 'x:y.smm']) {
    assert.throws(() => register([a.source], file))
  }
  fs.symlinkSync(b.dir, path.join(a.dir, 'redirect'), 'junction')
  assert.throws(() => register([a.source], 'redirect/' + rel))
})

test('only same-origin POST can read authorized chapters and config changes apply immediately', async t => {
  const { source, write, dir } = fixture(t)
  write('.run/local.json', JSON.stringify({ wiki: [source] }))
  const server = createServer((req, res) => serveWiki(dir, req, res))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const options = {
    method: 'POST',
    headers: {
      Origin: url,
      'Content-Type': 'application/json',
      'X-Mind-Map': 'wiki'
    },
    body: JSON.stringify({ action: 'read', ref })
  }
  assert.equal((await fetch(url)).status, 403)
  assert.equal(
    (
      await fetch(url, {
        ...options,
        headers: { ...options.headers, Origin: 'https://example.org' }
      })
    ).status,
    403
  )
  assert.match(await (await fetch(url, options)).text(), /原文/)
  write('.run/local.json', '{}')
  const failed = await fetch(url, options)
  assert.equal(failed.status, 400)
  assert.doesNotMatch(await failed.text(), /原文|wiki-test-/)
})
