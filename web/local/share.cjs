const fs = require('node:fs')
const path = require('node:path')
const {
  assertReaderPackageSafe,
  approveCandidate,
  createCandidate,
  createReaderPackage
} = require('./reader.ts')
const { readRef } = require('./wiki-ref.ts')

const usage = `用法：
  node share.cjs create SOURCE.smm OUTPUT_DIR --version VERSION --read-token TOKEN [--edit-token TOKEN] [--wiki-ref REPO:PATH#HEADING] [--commit HASH]
  node share.cjs candidate READER_PACKAGE.json REQUEST.json OUTPUT.json --editor-token TOKEN --author NAME
  node share.cjs approve READER_PACKAGE.json CANDIDATE.json OUTPUT_DIR --reviewer NAME --review-token TOKEN --version VERSION --commit HASH`

function fail(message) {
  throw Error(message + '\n\n' + usage)
}

function args(argv) {
  const values = { _: [] }
  const booleanFlags = new Set(['allow-all-wiki'])
  for (let i = 0; i < argv.length; i++) {
    const item = argv[i]
    if (!item.startsWith('--')) values._.push(item)
    else {
      const key = item.slice(2)
      if (booleanFlags.has(key)) {
        values[key] = true
        continue
      }
      const value = argv[++i]
      if (!value || value.startsWith('--')) fail('缺少参数 --' + key)
      ;(values[key] ||= []).push(value)
    }
  }
  return values
}

function one(values, key, required = true) {
  const value = values[key]?.[0]
  if (required && !value) fail('缺少参数 --' + key)
  return value
}

function json(file) {
  try {
    return JSON.parse(fs.readFileSync(path.resolve(file), 'utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    fail('无法读取 JSON · ' + file + ' · ' + error.message)
  }
}

function allRefs(doc) {
  const result = []
  const visit = node => {
    if (!node || typeof node !== 'object') return
    const data = node.data
    if (data && Array.isArray(data.wikiRefs))
      data.wikiRefs.forEach(ref => result.push(readRef(ref)))
    if (Array.isArray(node.children)) node.children.forEach(visit)
  }
  visit(doc.root)
  return result.filter((ref, index) =>
    result.findIndex(item => JSON.stringify(item) === JSON.stringify(ref)) === index
  )
}

function wikiRefs(values) {
  return (values['wiki-ref'] || []).map(value => {
    const match = /^([^:]+):(.+?)#(.+)$/.exec(value)
    if (!match) fail('Wiki 引用应为 REPO:PATH#HEADING · ' + value)
    const [repo, file, heading] = match.slice(1)
    const versioned = repo.split('@')
    return readRef({
      repo: versioned[0],
      ...(versioned[1] ? { version: versioned[1] } : {}),
      path: file,
      heading
    })
  })
}

function html(pkg) {
  const data = JSON.stringify(pkg).replace(/</g, '\\u003c')
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
  <title>思维导图阅读件</title>
  <style>
    :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
    body { margin: 0; background: #f6f8fb; color: #17212b; }
    header { position: sticky; top: 0; z-index: 2; padding: 18px max(18px, calc((100vw - 1100px) / 2)); background: #153e50; color: white; box-shadow: 0 2px 12px #0003; }
    main { max-width: 1100px; margin: 0 auto; padding: 18px; }
    .meta { display: flex; gap: 12px; flex-wrap: wrap; align-items: baseline; }
    h1 { margin: 0; font-size: 1.35rem; } h2 { margin: 0 0 12px; }
    #version, #provenance, #matches { opacity: .78; font-size: .85rem; }
    .toolbar { display: flex; gap: 8px; flex-wrap: wrap; margin: 14px 0; }
    input, button { font: inherit; border: 1px solid #a9b8c6; border-radius: 7px; padding: 7px 10px; background: white; color: #17212b; }
    input { min-width: 260px; flex: 1; } button { cursor: pointer; } button:hover { border-color: #0c8c86; }
    #tree { list-style: none; padding: 0; margin: 0; } #tree > li { margin: 10px 0; }
    details { background: white; border: 1px solid #d7e0e8; border-radius: 9px; padding: 8px 12px; }
    summary { cursor: pointer; display: flex; gap: 10px; align-items: center; font-weight: 650; }
    summary .uid { margin-left: auto; color: #698092; font-weight: 400; font-size: .78rem; }
    ul { list-style: none; padding-left: 26px; margin: 9px 0 0; } li { margin: 8px 0; }
    .node-body { border-left: 3px solid #93eee1; padding: 5px 0 5px 14px; margin: 10px 0 0; }
    .note { white-space: pre-wrap; margin: 0 0 10px; } img { max-width: min(100%, 720px); max-height: 420px; display: block; border-radius: 6px; }
    .refs { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; margin-top: 10px; } .refs strong { font-size: .85rem; }
    .chapter { font-size: .82rem; } .denied { color: #b42318; }
    @media (prefers-color-scheme: dark) { body { background: #11191f; color: #e9eef2; } details, input, button { background: #19252d; color: #e9eef2; border-color: #3e515e; } summary .uid { color: #9bb0bd; } }
  </style>
</head>
<body>
  <header>
    <div class="meta"><h1 id="title">思维导图阅读件</h1><span id="version"></span><span id="provenance"></span></div>
  </header>
  <main>
    <div class="toolbar"><input id="search" placeholder="搜索标题、备注或 UID" autocomplete="off"><button id="expand" type="button">全部展开</button><button id="collapse" type="button">全部折叠</button><span id="matches"></span></div>
    <ul id="tree"></ul>
    <div id="reader-root" aria-live="polite"></div>
  </main>
  <script id="reader-package" type="application/json">${data}</script>
  <script src="./reader.js"></script>
</body>
</html>
`
}

function writePackage(pkg, output) {
  assertReaderPackageSafe(pkg)
  fs.mkdirSync(output, { recursive: true })
  fs.writeFileSync(path.join(output, 'index.html'), html(pkg), 'utf8')
  fs.copyFileSync(path.join(__dirname, 'reader.js'), path.join(output, 'reader.js'))
  fs.writeFileSync(path.join(output, 'reader-package.json'), JSON.stringify(pkg, null, 2) + '\n', 'utf8')
  fs.writeFileSync(
    path.join(output, 'manifest.json'),
    JSON.stringify({ format: pkg.format, formatVersion: pkg.formatVersion, manifest: pkg.manifest }, null, 2) + '\n',
    'utf8'
  )
}

async function create(values) {
  const [source, output] = values._.slice(1)
  if (!source || !output) fail('create 需要 SOURCE.smm 和 OUTPUT_DIR')
  const doc = json(source)
  const refs = values['allow-all-wiki'] ? allRefs(doc) : wikiRefs(values)
  const pkg = await createReaderPackage(doc, {
    mapVersion: one(values, 'version'),
    sourceCommit: one(values, 'commit', false) || 'working-tree',
    readTokens: values['read-token'] || [],
    editTokens: values['edit-token'] || [],
    allowedWikiRefs: refs,
    title: one(values, 'title', false)
  })
  writePackage(pkg, output)
  console.log(JSON.stringify({ output: path.resolve(output), version: pkg.manifest.mapVersion, mapId: pkg.manifest.mapId }))
}

async function candidate(values) {
  const [packageFile, requestFile, output] = values._.slice(1)
  if (!packageFile || !requestFile || !output) fail('candidate 需要 READER_PACKAGE.json、REQUEST.json 和 OUTPUT.json')
  const pkg = assertReaderPackageSafe(json(packageFile))
  const result = await createCandidate(pkg, json(requestFile), {
    editorToken: one(values, 'editor-token'),
    author: one(values, 'author')
  })
  fs.writeFileSync(path.resolve(output), JSON.stringify(result, null, 2) + '\n', 'utf8')
  console.log(JSON.stringify({ output: path.resolve(output), id: result.id, status: result.status }))
}

async function approve(values) {
  const [packageFile, candidateFile, output] = values._.slice(1)
  if (!packageFile || !candidateFile || !output) fail('approve 需要 READER_PACKAGE.json、CANDIDATE.json 和 OUTPUT_DIR')
  const pkg = assertReaderPackageSafe(json(packageFile))
  const result = await approveCandidate(pkg, json(candidateFile), {
    reviewer: one(values, 'reviewer'),
    reviewerToken: one(values, 'review-token'),
    version: one(values, 'version'),
    sourceCommit: one(values, 'commit')
  })
  writePackage(result.package, output)
  fs.writeFileSync(path.join(output, 'candidate.json'), JSON.stringify(result.candidate, null, 2) + '\n', 'utf8')
  console.log(JSON.stringify({ output: path.resolve(output), version: result.package.manifest.mapVersion, candidate: result.candidate.id }))
}

async function main() {
  const values = args(process.argv.slice(2))
  const action = values._[0]
  if (action === 'create') return create(values)
  if (action === 'candidate') return candidate(values)
  if (action === 'approve') return approve(values)
  fail('操作必须是 create、candidate 或 approve')
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})

module.exports = { html, writePackage }
