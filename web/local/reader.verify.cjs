const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { chromium } = require(require.resolve('playwright', {
  paths: [__dirname, __dirname + '/../../../mind-map/web', __dirname + '/../../../../mind-map/web']
}))

const fixture = {
  layout: 'logicalStructure',
  root: {
    data: {
      uid: 'root',
      text: '离线阅读示例',
      mmMeta: { formatVersion: 1, mapId: 'offline-demo', title: '离线阅读示例' },
      imgMap: { hero: 'data:image/png;base64,aW1hZ2U=' }
    },
    children: [
      {
        data: {
          uid: 'gateway',
          text: '网关',
          note: '可搜索的备注',
          expand: false,
          image: 'hero',
          wikiRefs: [{ repo: 'wiki', path: 'domain/architecture.md', heading: '2.1 系统边界总图' }]
        },
        children: [{ data: { uid: 'device', text: '设备节点' }, children: [] }]
      }
    ]
  }
}

;(async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mind-map-reader-'))
  const source = path.join(folder, 'source.smm')
  const output = path.join(folder, 'package')
  fs.writeFileSync(source, JSON.stringify(fixture), 'utf8')
  const built = spawnSync(process.execPath, [
    'share.cjs',
    'create',
    source,
    output,
    '--version',
    'review-1',
    '--commit',
    '0123456789abcdef',
    '--read-token',
    'viewer',
    '--wiki-ref',
    'wiki:domain/architecture.md#2.1 系统边界总图'
  ], { cwd: __dirname, encoding: 'utf8' })
  assert.equal(built.status, 0, built.stderr)
  const packageText = fs.readFileSync(path.join(output, 'reader-package.json'), 'utf8')
  assert.doesNotMatch(packageText, /[A-Za-z]:[\\/]|https?:\/\//i)

  const browser = await chromium.launch({ channel: 'chrome' })
  const requests = []
  try {
    const page = await browser.newPage()
    page.on('request', request => requests.push(request.url()))
    const file = 'file:///' + path.join(output, 'index.html').replaceAll('\\', '/')
    await page.goto(file)
    await page.locator('#reader-root h1').waitFor()
    assert.match(await page.locator('#reader-root').innerText(), /无权访问/)
    assert.equal(await page.locator('#tree details').count(), 0)

    await page.goto(file + '?access=viewer')
    await page.locator('#tree details[data-uid="gateway"]').waitFor()
    assert.equal(await page.locator('#tree details[data-uid="gateway"]').evaluate(node => node.open), false)
    assert.equal(await page.locator('#tree img').count(), 1)
    await page.locator('#search').fill('设备节点')
    await page.locator('#tree details[data-uid="device"]').waitFor()
    assert.match(await page.locator('#matches').innerText(), /筛选结果/)
    await page.locator('#search').fill('')
    await page.locator('#expand').click()
    assert.equal(await page.locator('#tree details[data-uid="gateway"]').evaluate(node => node.open), true)
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} }, configurable: true }))
    await page.locator('.chapter').click()
    assert.equal(await page.locator('body').getAttribute('data-copied'), '[[domain/architecture.md#2.1 系统边界总图]]')
    assert.equal(await page.locator('#save,#edit,#candidate').count(), 0)
    assert.deepEqual(requests.filter(url => /^https?:/i.test(url)), [])
    console.log('Offline reader authorization, search, collapse, image, chapter copy and no-network checks OK')
  } finally {
    await browser.close()
    fs.rmSync(folder, { recursive: true, force: true })
  }
})().catch(error => {
  console.error(error)
  process.exitCode = 1
})
