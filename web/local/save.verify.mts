// Regression for choosing the source as a Save As destination. All files are private to Chrome.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { compileGraph } from './graph-compiler.ts'
import { prepare } from './model.mjs'

const original = '01-system.smm'
const fixture = compileGraph(prepare({
  root: {
    data: {
      uid: 'root', text: '系统边界', note: '原始备注',
      mmMeta: { formatVersion: 1, mapId: 'system', edges: [] },
      imgMap: { pixel: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' }
    },
    children: [{ data: { uid: 'child', text: '节点', image: 'pixel' } }]
  }
}).doc)
assert.ok(fixture.ok)
const bytes = JSON.stringify(fixture.doc)
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(6000)
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/maps/' + original, route => route.fulfill({ json: fixture.doc }))
  const base = 'http://127.0.0.1:' + (process.env.MAP_PORT || 18088)
  await page.goto(base + '/?map=' + original + '&mapId=system')
  const state = (text: string) => page.locator('#state').filter({ hasText: text }).waitFor()
  await state('本机示例')

  await page.evaluate(async ({ original, bytes }) => {
    const dir = await navigator.storage.getDirectory()
    const file = await dir.getFileHandle(original, { create: true })
    const writer = await file.createWritable()
    await writer.write(bytes)
    await writer.close()
    Object.assign(window, {
      showOpenFilePicker: async () => [file],
      showDirectoryPicker: async () => dir,
      showSaveFilePicker: () => {
        // Chromium truncates a confirmed existing destination before returning it.
        document.body.dataset.unsafePicker = 'called'
        throw Error('unexpected save picker')
      }
    })
  }, { original, bytes })
  const read = (name: string) => page.evaluate(async name => {
    const dir = await navigator.storage.getDirectory()
    return (await (await dir.getFileHandle(name)).getFile()).text()
  }, name)
  const menu = async (id: string) => {
    if (await page.locator('#menu').isHidden()) await page.click('#more')
    await page.click(id)
  }
  const submit = async (name: string) => {
    await page.waitForSelector('#saveDialog[open]')
    await page.fill('#saveName', name)
    await page.click('#saveCreate')
  }
  const rejectOriginal = async () => {
    await submit(original)
    await page.locator('#saveError').filter({ hasText: '已有' }).waitFor()
    assert.equal(await read(original), bytes)
    await page.keyboard.press('Escape')
    await page.waitForSelector('#saveDialog', { state: 'hidden' })
    await page.waitForSelector('#save:enabled')
  }

  await page.click('#save')
  await rejectOriginal()
  await menu('#compile')
  await rejectOriginal()
  await state('本机示例')
  await page.click('#open')
  await state('已保存 · ' + original)

  // A delayed open must not inherit the other document's active save handle.
  let release!: () => void
  const pendingOpen = new Promise<void>(resolve => { release = resolve })
  const other = structuredClone(fixture.doc)
  other.root.data.text = '另一份导图'
  other.root.data.mmMeta.mapId = 'route'
  await page.route('**/maps/02-route.smm', async route => {
    await pendingOpen
    await route.fulfill({ json: other })
  })
  const requested = page.waitForRequest('**/maps/02-route.smm')
  await page.locator('#samples button').nth(1).click()
  await requested
  await menu('#saveAs')
  await page.waitForSelector('#saveDialog[open]')
  release()
  await page.locator('#toast').filter({ hasText: '正在保存' }).waitFor()
  await page.click('#saveCancel')
  await state('已保存 · ' + original)
  assert.equal(await page.innerText('#title'), '系统边界')

  await page.click('#edit')
  await page.fill('#memo', '保留这条新备注')
  await page.click('#apply')
  await state('未保存')
  await menu('#saveAs')
  await rejectOriginal()
  await state('未保存')
  assert.ok(await page.evaluate(() => localStorage.getItem('map-local-draft-v1')))

  await page.evaluate(() => {
    Object.assign(window, {
      showDirectoryPicker: async () => { throw new DOMException('拒绝授权', 'NotAllowedError') }
    })
  })
  await menu('#saveAs')
  await submit('refused.smm')
  await page.locator('#saveError').filter({ hasText: '未获得文件夹读写权限' }).waitFor()
  await page.click('#saveCancel')
  await state('未保存')
  assert.equal(await read(original), bytes)
  await page.evaluate(() => {
    Object.assign(window, { showDirectoryPicker: () => navigator.storage.getDirectory() })
  })

  await menu('#fork')
  await submit('new.smm')
  await state('未保存')
  const fork = JSON.parse(await read('new.smm'))
  assert.notEqual(fork.root.data.mmMeta.mapId, 'system')
  await page.keyboard.press('Control+Shift+s')
  await submit('review.smm')
  await state('已保存 · review.smm')
  const expected = structuredClone(fixture.doc)
  expected.root.data.note = '保留这条新备注'
  assert.deepEqual(JSON.parse(await read('review.smm')), compileGraph(expected).doc)

  await page.click('#open')
  await state('已保存 · ' + original)
  await page.click('#edit')
  await page.fill('#memo', '正常保存')
  await page.click('#apply')
  await page.keyboard.press('Control+s')
  await state('已保存 · ' + original)
  expected.root.data.note = '正常保存'
  assert.deepEqual(JSON.parse(await read(original)), compileGraph(expected).doc)
  await page.locator('#samples button').first().click()
  await page.locator('#note').filter({ hasText: '原始备注' }).waitFor()
  await page.click('#open')
  await page.locator('#note').filter({ hasText: '正常保存' }).waitFor()

  await page.evaluate(() => { Object.assign(window, { showDirectoryPicker: undefined }) })
  const pending = page.waitForEvent('download')
  await menu('#saveAs')
  const download = await pending
  assert.equal(download.suggestedFilename(), '01-system-副本.smm')
  assert.equal(await download.failure(), null)
  await state('已保存 · ' + original)
  await page.evaluate(async name => {
    const dir = await navigator.storage.getDirectory()
    const stream = await (await dir.getFileHandle(name)).createWritable()
    await stream.write('外部修改')
    await stream.close()
  }, original)
  await page.click('#save')
  await page.locator('#toast').filter({ hasText: '外部修改' }).waitFor()
  await state('未保存')
  assert.equal(await read(original), '外部修改')
  const draft = await page.evaluate(() => JSON.parse(localStorage.getItem('map-local-draft-v1')!))
  assert.equal(draft.doc.root.data.note, '正常保存')
  assert.equal(await page.getAttribute('body', 'data-unsafe-picker'), null)
  assert.deepEqual(errors, [])
  console.log('No overwrite on collisions, draft preserved, copy, fork, direct save, reopen and download OK')
} finally {
  await browser.close()
}
