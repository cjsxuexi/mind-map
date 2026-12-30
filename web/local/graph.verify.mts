// Run with MAP_PORT pointing at this worktree's local server. No private samples needed.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const base = 'http://127.0.0.1:' + (process.env.MAP_PORT || 18139)
const nodes = Array.from({ length: 40 }, (_, i) => ({
  uid: 'n' + i,
  x: 80 + (i % 8) * 125,
  y: 62 + Math.floor(i / 8) * 105
}))
const children = nodes.map(({ uid }, i) => ({
  data: { uid, text: i === 2 ? '很长的节点标题'.repeat(5) : '节点' + i }
}))
const edges = [
  ...nodes.slice(1).map(({ uid }, i) => ({
    edgeId: 'e' + i,
    from: 'n0',
    to: uid,
    label: i === 1 ? '很长的关系标签'.repeat(5) : '连接' + i
  })),
  { edgeId: 'parallel', from: 'n0', to: 'n1', kind: '<-->', label: '双向\n连接' },
  { edgeId: 'loop', from: 'n0', to: 'n0', kind: '-.->', label: '重试' }
]
const sample = {
  root: {
    data: {
      uid: 'root', role: 'overview', text: '总览',
      mmMeta: {
        mapId: 'graph-test', formatVersion: 1, groups: 1, edges,
        graphLayout: { version: 1, nodes, edges: [] }
      }
    },
    children: [{ data: { uid: 'group', text: '分组', role: 'group' }, children }]
  }
}

const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  const errors: string[] = []
  page.setDefaultTimeout(5000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/maps/graph-test.smm', route => route.fulfill({ json: sample }))
  await page.goto(base + '/?map=graph-test.smm')
  const dot = page.locator('.point[data-uid="n0"] .dot')
  await dot.waitFor()
  assert.equal(await page.locator('.point').count(), nodes.length)
  assert.equal(await page.locator('.edge-label').count(), edges.length)
  assert.equal(await page.locator('.edge-label[data-to="n1"] tspan').count(), 3)
  const loop = page.locator('.wire[data-edge-id="loop"]')
  assert.equal(await loop.getAttribute('stroke-dasharray'), '6 5')

  // A loop counts once, each parallel edge counts, and long names still fit.
  await page.click('#network')
  const title = page.locator('#graph strong')
  assert.match(await title.innerText(), /节点0\s*·\s*41 条关系/)
  for (const limit of [194, 174])
    assert.equal(await page.locator(`#graph text[textLength="${limit}"]`).count(), 1)
  const neighbor = page.locator('#graph g[role=button]').filter({ hasText: /^节点1$/ })
  await neighbor.first().press('Enter')
  assert.match(await title.innerText(), /节点1\s*·\s*2 条关系/)
  await page.keyboard.press('Escape')

  await page.locator('.wire-hit[data-edge-id="parallel"]').press('Enter')
  assert.equal(await page.inputValue('#label'), '双向\n连接')
  await page.click('#cancel')
  await page.locator('.point[data-uid="n3"]').dispatchEvent('dblclick')
  await page.fill('#memo', '只改备注')
  await page.click('#apply')
  const svg = () => page.locator('svg.topology').evaluate(el => el.outerHTML)
  const edited = await svg()

  // Count browser layouts, not elapsed time, so the regression check is
  // independent of machine speed. Include the final geometry flush.
  const session = await page.context().newCDPSession(page)
  await session.send('Performance.enable')
  async function layouts() {
    const { metrics } = await session.send('Performance.getMetrics')
    const counter = metrics.find(metric => metric.name === 'LayoutCount')
    assert.ok(counter)
    return counter.value
  }
  const start = await layouts()
  const times = await page.evaluate(() => {
    const samples: number[] = []
    for (let i = 0; i < 10; i++) {
      const button = document.querySelector<HTMLButtonElement>(i % 2 ? '#redo' : '#undo')!
      if (button.disabled) throw Error('Missing history entry')
      const t = performance.now()
      button.click()
      document.querySelector('svg.topology')!.getBoundingClientRect()
      samples.push(performance.now() - t)
    }
    return samples
  })
  const perRedraw = ((await layouts()) - start) / times.length
  assert.ok(perRedraw < nodes.length, 'Unexpected layouts per redraw: ' + perRedraw)
  assert.equal(await page.innerText('#note'), '只改备注')
  assert.equal(await svg(), edited)

  const initial = await dot.boundingBox()
  assert.ok(initial)
  const x = initial.x + initial.width / 2
  const y = initial.y + initial.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  const beforeDrag = await layouts()
  await page.mouse.move(x + 32, y + 18)
  const during = await dot.boundingBox()
  assert.ok(during && Math.abs(during.x - initial.x - 32) < 1)
  assert.ok(Math.abs(during.y - initial.y - 18) < 1)
  const dragLayouts = (await layouts()) - beforeDrag
  assert.ok(dragLayouts < edges.length, 'Unexpected layouts during drag: ' + dragLayouts)
  await page.mouse.up()
  assert.deepEqual(await dot.boundingBox(), during)
  await page.click('#undo')
  assert.equal(await svg(), edited)
  assert.deepEqual(errors, [])
  console.log({ perRedraw, dragLayouts, redrawMs: times.map(ms => +ms.toFixed(1)) })
} finally {
  await browser.close()
}
