// Run against the workbench with the route, decision and system samples.
import assert from 'node:assert/strict'
import { chromium, type Locator } from 'playwright'
import type { GraphEdge } from './graph-compiler.ts'
import { rows } from './model.mjs'

const base = 'http://127.0.0.1:' + (process.env.MAP_PORT || 18128)
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(5000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const sample = (file: string) => page.locator(`#samples [data-name="${file}"]`).click()
  const decision = page.locator('.flow-node[data-uid="flow-decision"]')
  const route = page.locator('.smm-node[data-uid="route-A"]')
  const retry = page.locator('.flow-edge[data-from="flow-merge"][data-to="flow-decision"]')
  const shape = page.locator('#flowControls select')
  const relation = (label: string) => page.locator('#relations .rel').filter({ hasText: label })
  const viewport = () => page.locator('#canvas > svg > g').first().getAttribute('transform')
  const drag = async (x: number, y: number) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 37, y + 21, { steps: 5 })
    await page.mouse.up()
  }
  const adjustView = async () => {
    await page.click('#plus')
    const zoomed = await viewport()
    const box = await page.locator('#canvas').boundingBox()
    assert.ok(box)
    await drag(box.x + 12, box.y + 12)
    const adjusted = await viewport()
    assert.ok(adjusted && adjusted !== zoomed, 'dragging the background should pan')
    return adjusted
  }
  const editNode = async (node: Locator, title?: string) => {
    await node.dblclick()
    if (title) await page.fill('#name', title)
    await page.fill('#memo', '保留画布位置')
    await page.click('#apply')
    await page.locator('#note').filter({ hasText: '保留画布位置' }).waitFor()
  }
  const confirm = async (button: Locator, text: RegExp, accept = false) => {
    const [dialog] = await Promise.all([
      page.waitForEvent('dialog').then(async d => {
        if (accept) await d.accept()
        else await d.dismiss()
        return d
      }),
      button.click()
    ])
    assert.equal(dialog.type(), 'confirm')
    assert.match(dialog.message(), text)
  }

  await page.goto(base + '/?map=02-route.smm', { waitUntil: 'domcontentloaded' })
  await route.waitFor()
  await page.click('#sidebar')
  await page.locator('aside').waitFor({ state: 'hidden' })
  const routeView = await adjustView()
  const routeBox = await route.boundingBox()
  await editNode(route)
  await route.waitFor()
  assert.equal(await viewport(), routeView, 'route edit')
  assert.deepEqual(await route.boundingBox(), routeBox, 'opening details should not move the root')
  await page.click('#undo')
  await route.waitFor()
  assert.equal(await viewport(), routeView, 'route undo')
  await sample('03-decision.smm')
  await decision.waitFor()
  const [system] = await Promise.all([
    page.waitForResponse('**/maps/01-system.smm'),
    sample('01-system.smm')
  ])
  const members = rows(await system.json()).filter(
    row => !['overview', 'group'].includes(row.node.data.role)
  )
  await page.locator('.topology .point').first().waitFor()
  assert.equal(await page.locator('.point').count(), members.length)
  const graphView = await adjustView()
  const dot = page.locator('.point[data-uid="system-gw"] .dot')
  const before = await dot.boundingBox()
  assert.ok(before)
  await drag(before.x + before.width / 2, before.y + before.height / 2)
  assert.equal(await viewport(), graphView, 'dragging a graph node')
  const moved = await dot.boundingBox()
  assert.ok(moved && Math.abs(moved.x - before.x - 37) < 1 && Math.abs(moved.y - before.y - 21) < 1)
  await editNode(dot)
  assert.equal(await viewport(), graphView, 'graph edit')
  assert.deepEqual(await dot.boundingBox(), moved)
  await page.click('#undo')
  await page.click('#undo')
  assert.equal(await viewport(), graphView, 'graph undo')
  await sample('02-route.smm')
  await route.waitFor()
  assert.ok(await page.isVisible('#focus'))
  await sample('03-decision.smm')
  await decision.waitFor()
  assert.equal(await page.locator('.flow-node').count(), 6)
  assert.equal(await page.locator('.flow-edge').count(), 7)
  assert.ok(await retry.getAttribute('stroke-dasharray'))
  await page.click('#sidebar')
  await page.locator('aside').waitFor({ state: 'hidden' })
  await page.click('#fit')
  const problems = await retry.evaluate(path => {
    if (!(path instanceof SVGPathElement)) throw Error('Expected a retry path')
    const frame = document.querySelector('.flowchart')!.getBoundingClientRect()
    const shapes = document.querySelectorAll<SVGGeometryElement>('.flow-shape')
    const captions = document.querySelectorAll('.flow-captions text')
    const issues: string[] = []
    const length = path.getTotalLength()
    for (const shape of shapes) {
      // Test the filled polygon, including diamonds, in its own coordinate space.
      const local = shape.getScreenCTM()!.inverse().multiply(path.getScreenCTM()!)
      for (let d = 1; d < length - 1; d += 2) {
        if (shape.isPointInFill(path.getPointAtLength(d).matrixTransform(local))) {
          issues.push('Retry crosses ' + shape.closest('[data-uid]')?.getAttribute('data-uid'))
          break
        }
      }
    }
    const elements = [...shapes, ...captions]
    for (const [i, el] of elements.entries()) {
      const a = el.getBoundingClientRect()
      const name = el.textContent || el.parentElement?.dataset.uid
      if (a.left < frame.left || a.right > frame.right || a.top < frame.top || a.bottom > frame.bottom)
        issues.push('Clipped: ' + name)
      for (const other of elements.slice(i + 1)) {
        const b = other.getBoundingClientRect()
        if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)
          issues.push(`Overlap: ${name} / ${other.textContent || other.parentElement?.dataset.uid}`)
      }
    }
    return issues
  })
  assert.deepEqual(problems, [])
  await page.click('#sidebar')

  // Use a private, temporary Chrome file for both writes and for reopening.
  const filename = 'flow-copy.smm'
  const directory = await page.evaluateHandle(async name => {
    const dir = await navigator.storage.getDirectory()
    Object.assign(window, {
      showDirectoryPicker: async () => dir,
      showOpenFilePicker: async () => [await dir.getFileHandle(name)]
    })
    return dir
  }, filename)
  const save = async (create = false): Promise<GraphEdge[]> => {
    await page.click('#save')
    if (create) {
      await page.fill('#saveDialog #saveName', filename)
      await page.click('#saveCreate')
    }
    await page.locator('#state').filter({ hasText: '已保存' }).waitFor()
    const content = await directory.evaluate(async (dir, name) => {
      const file = await dir.getFileHandle(name)
      return (await file.getFile()).text()
    }, filename)
    return JSON.parse(content).root.data.mmMeta.edges
  }
  const original = await save(true)
  await page.click('#fit')
  const fitted = await viewport()
  const flowView = await adjustView()
  await editNode(decision, '是否需要重发？')
  assert.equal(await viewport(), flowView, 'flow edit')
  await page.click('#undo')
  assert.equal(await viewport(), flowView, 'flow undo')
  await page.click('#redo')
  assert.equal(await viewport(), flowView, 'flow redo')
  await page.click('#sidebar')
  await page.locator('aside').waitFor({ state: 'hidden' })
  await decision.click()
  await page.locator('aside').waitFor({ state: 'visible' })
  assert.equal(await viewport(), flowView, 'opening node details')
  await page.click('#fit')
  assert.equal(await viewport(), fitted, 'explicit fit')
  const shapeView = await adjustView()
  const note = await page.innerText('#note')
  assert.equal(await shape.inputValue(), 'compact-diamond')
  const polygon = decision.locator('polygon')
  const width = await polygon.evaluate(p => p.getBoundingClientRect().width)
  await shape.selectOption('diamond')
  assert.equal(await viewport(), shapeView, 'shape change')
  assert.ok(await polygon.evaluate(p => p.getBoundingClientRect().width) > width)
  await shape.selectOption('rounded-rectangle')
  await decision.locator('rect').waitFor()

  const edit = relation('否，直接查').getByRole('button', { name: '编辑' })
  for (const accept of [false, true]) {
    await edit.click()
    assert.equal(await page.inputValue('#to'), 'flow-result')
    await page.selectOption('#to', 'flow-end')
    await confirm(page.locator('#apply'), /改道/, accept)
  }
  await page.getByRole('button', { name: '添加条件关系' }).click()
  await page.selectOption('#to', 'flow-end')
  await page.selectOption('#kind', '-.->')
  await page.fill('#label', '并行复核')
  await page.click('#apply')
  const parallel = page.locator('.flow-edge[data-from="flow-decision"][data-to="flow-end"]')
  assert.equal(await parallel.count(), 2)
  await edit.click()
  assert.equal(await page.inputValue('#to'), 'flow-end')
  await page.selectOption('#to', 'flow-result')
  await page.fill('#label', '否，查结果')
  await confirm(page.locator('#apply'), /改道/, true)
  await confirm(relation('并行复核').getByRole('button', { name: '删除' }), /删除/)

  assert.equal(await viewport(), shapeView, 'condition edits')
  const saved = await save()
  const expected = original.map(edge =>
    edge.label === '否，直接查' ? { ...edge, label: '否，查结果' } : edge
  )
  assert.deepEqual(saved.slice(0, original.length), expected)
  assert.equal(saved.length, original.length + 1)
  assert.ok(saved.every(edge => edge.edgeId))
  assert.equal(new Set(saved.map(edge => edge.edgeId)).size, saved.length)
  await sample('02-route.smm')
  await route.waitFor()
  await page.click('#open')
  await decision.click()
  assert.equal(await viewport(), fitted, 'reopened file should fit')
  assert.equal(await page.innerText('#title'), '是否需要重发？')
  assert.equal(await shape.inputValue(), 'rounded-rectangle')
  assert.equal(await page.innerText('#note'), note)
  await relation('否，查结果').waitFor()
  await relation('并行复核').waitFor()
  assert.ok(await parallel.getAttribute('stroke-dasharray'))
  assert.ok(await retry.getAttribute('stroke-dasharray'))
  assert.deepEqual(errors, [])
  console.log(`Flow editing and file round trip OK, system nodes: ${members.length}`)
} finally {
  await browser.close()
}
