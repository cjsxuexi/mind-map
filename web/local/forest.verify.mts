// Run with Node 24 against a running workbench. No registered maps required.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { compileGraph } from './graph-compiler.ts'
import { prepare } from './model.mjs'

const position = { customLeft: 1200, customTop: 1800 }
const source = prepare({
  root: {
    data: {
      uid: 'main',
      text: '主图',
      mmMeta: { formatVersion: 1, mapId: 'forest', edges: [] },
      imgMap: {
        pixel: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
      },
      freeNodeTrees: [
        {
          data: { uid: 'second', text: '第二画布' },
          children: [
            {
              data: { uid: 'folded', text: '折叠分支', expand: false },
              children: [
                {
                  data: {
                    uid: 'target',
                    text: '超时',
                    note: '仅第二画布',
                    image: 'pixel'
                  }
                }
              ]
            }
          ]
        },
        {
          data: { uid: 'auto', text: '第三画布' },
          children: [{ data: { uid: 'other', text: '自动布局' } }]
        },
        {
          data: { uid: 'fixed', text: '指定坐标', ...position },
          children: [{ data: { uid: 'remote', text: '远端分支' } }]
        },
        { data: { uid: 'conflict', text: '相同坐标', ...position } }
      ]
    },
    children: [{ data: { uid: 'first', text: '超时' } }]
  }
})
// Include the compiler's generated metadata before comparing the entire file.
const input = compileGraph(source.doc)
assert.ok(input.ok)

const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(5000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const nodes = page.locator('#canvas [data-uid]')
  const checkLayout = async (expanded: boolean) => {
    const expected = [
      'main',
      'first',
      'second',
      'folded',
      'auto',
      'other',
      'fixed',
      'remote',
      'conflict'
    ]
    if (expanded) expected.push('target')
    await nodes.nth(expected.length - 1).waitFor()
    const boxes = await nodes.evaluateAll(groups =>
      groups.map(group => {
        if (!(group instanceof SVGGElement)) throw Error('Expected an SVG node group')
        const { left, right, top, bottom } = group.getBoundingClientRect()
        const { e, f } = group.transform.baseVal.getItem(0).matrix
        const anchor = { customLeft: e, customTop: f }
        return { uid: group.dataset.uid, left, right, top, bottom, anchor }
      })
    )
    assert.deepEqual(boxes.map(b => b.uid).sort(), expected.sort())
    for (const [index, a] of boxes.entries()) {
      for (const b of boxes.slice(index + 1)) {
        assert.ok(
          a.right <= b.left ||
            b.right <= a.left ||
            a.bottom <= b.top ||
            b.bottom <= a.top,
          `Overlapping nodes: ${a.uid} and ${b.uid}`
        )
      }
    }
    // Compare canvas coordinates independently of fit-to-screen rounding.
    const anchors = new Map(boxes.map(box => [box.uid, box.anchor]))
    assert.deepEqual(anchors.get('fixed'), position)
    return anchors
  }
  await page.route('**/maps/forest.smm', route => route.fulfill({ json: input.doc }))
  const url = `http://127.0.0.1:${process.env.MAP_PORT || 18127}/?map=forest.smm`
  await page.goto(url)
  const initial = await checkLayout(false)
  const folded = page.locator('#canvas [data-uid="folded"]')
  await folded.locator('.smm-expand-btn').click()
  await checkLayout(true)
  await folded.hover()
  await folded.locator('.smm-expand-btn').click()
  await page.locator('#canvas [data-uid="target"]').waitFor({ state: 'detached' })
  assert.deepEqual(await checkLayout(false), initial)
  await page.fill('#search', '超时')
  await page
    .locator('#hits button')
    .filter({ hasText: '第二画布' })
    .click()
  const expanded = await checkLayout(true)
  assert.equal(await page.innerText('#uid'), 'target')
  assert.equal(await page.innerText('#note'), '仅第二画布')
  await page.click('#plus')
  const scale = await page.innerText('#scale')
  await page.click('#focus')
  await page.locator('#canvas [data-uid="target"]').waitFor()
  assert.equal(await nodes.count(), 1)
  await page.click('#back')
  assert.deepEqual(await checkLayout(true), expanded)
  assert.equal(await page.innerText('#scale'), scale)
  assert.equal(await page.innerText('#uid'), 'target')

  const filename = 'copy.smm'
  const directory = await page.evaluateHandle(async name => {
    const dir = await navigator.storage.getDirectory()
    Object.assign(window, {
      showDirectoryPicker: async () => dir,
      showOpenFilePicker: async () => [await dir.getFileHandle(name)]
    })
    return dir
  }, filename)
  await page.click('#save')
  await page.fill('#saveDialog #saveName', filename)
  await page.click('#saveCreate')
  await page
    .locator('#state')
    .filter({ hasText: '已保存' })
    .waitFor()
  const saved = await directory.evaluate(async (dir, name) => {
    const file = await dir.getFileHandle(name)
    return (await file.getFile()).text()
  }, filename)
  assert.deepEqual(JSON.parse(saved), input.doc)
  await page.click('#open')
  await page.locator('#canvas [data-uid="target"]').waitFor({ state: 'detached' })
  assert.deepEqual(await checkLayout(false), initial)
  assert.equal(await page.innerText('#uid'), 'main')
  await page.goto(url + '&perf=1')
  assert.deepEqual(await checkLayout(false), initial)
  await page.fill('#search', 'remote')
  await page.press('#search', 'Enter')
  await page.locator('#canvas [data-uid="remote"].chosen').waitFor()
  await page.click('#back')
  assert.deepEqual(await checkLayout(false), initial)
  assert.deepEqual(errors, [])
  console.log('Forest layout, same-name search, focus, return and file round trip OK')
} finally {
  await browser.close()
}
