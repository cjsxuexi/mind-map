// Run against the local test instance with both SMM examples in .run/maps.
const { chromium } = require(require.resolve('playwright', {
  paths: [__dirname, __dirname + '/../../../mind-map/web']
}))
const assert = require('node:assert/strict')
const fs = require('node:fs')
const base = 'http://127.0.0.1:' + (process.env.MAP_PORT || '18088')
const read = name => JSON.parse(fs.readFileSync('.run/maps/' + name, 'utf8'))
const thousand = () => {
  let i = 0
  function branch(remaining) {
    let uid = 'n' + i++
    return {
      data: { uid, text: uid },
      children: remaining
        ? Array.from({ length: remaining === 3 ? 9 : 10 }, () =>
            branch(remaining - 1)
          )
        : []
    }
  }
  const root = branch(3)
  root.data.mmMeta = { formatVersion: 1, mapId: 'demo' }
  return { root, layout: 'mindMap' }
}
;(async () => {
  const browser = await chromium.launch({ channel: 'chrome' })
  const errors = []
  try {
    const page = await browser.newPage({
      viewport: { width: 1366, height: 768 }
    })
    page.setDefaultTimeout(4500)
    page.on('pageerror', e => errors.push(e.message))
    page.on('request', r => {
      if (/^https?:/.test(r.url()) && !r.url().startsWith(base + '/'))
        errors.push('external request')
    })
    page.on('dialog', d => d.accept())
    const $ = s => page.locator(s),
      count = () => $('#canvas [data-uid]').count()
    const node = uid => $('[data-uid="' + uid + '"]')
    const click = s => $(s).click()
    const shot = name => page.screenshot({ path: '.run/' + name + '.png' })
    const wait = () => page.waitForTimeout(170)
    const open = async data => {
      await $('#file').setInputFiles({
        name: 'local.smm',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(data))
      })
      await wait()
    }
    await page.goto(base)
    await node('system-gw').waitFor()
    assert.equal(await count(), 31)
    await shot('sys')
    await click('#network')
    await shot('network')
    assert.equal(await $('#graph g[role=button]').count(), 7)
    await $('#graph g')
      .filter({ hasText: 'port-device' })
      .first()
      .click()
    await shot('device')
    await page.keyboard.press('Escape')
    await node('system-CLOUD').hover()
    await node('system-CLOUD')
      .locator('.smm-expand-btn')
      .click()
    await wait()
    assert.equal(await count(), 23)
    await $('#search').fill('system-dev')
    await $('#search').press('Enter')
    await node('system-dev').waitFor()
    assert.match(await $('#note').innerText(), /17005/)
    await click('#back')
    await wait()
    assert.equal(await count(), 23)
    await $('#level').selectOption('all')
    await wait()
    await node('system-CLOUD').click()
    await click('#focus')
    await wait()
    assert.equal(await count(), 9)
    const downloading = page.waitForEvent('download')
    await click('#more')
    await click('#export')
    const exportDoc = JSON.parse(
      fs.readFileSync(await (await downloading).path(), 'utf8')
    )
    assert.deepEqual(exportDoc, read('01-system.smm'))
    await click('#back')
    await wait()
    assert.equal(await count(), 31)
    assert.equal(await $('#state').innerText(), '本机示例')
    await click('#samples button:nth-child(2)')
    await node('route-H').waitFor()
    await wait()
    await shot('route')
    assert.equal(await count(), 14)
    await node('route-H').click()
    assert.match(await $('#note').innerText(), /resolved/)
    console.log(
      'Both diagrams, directed neighborhood, fold/search, focus/export and return OK'
    )
    const same = read('01-system.smm')
    const A = same.root.children[0].children[0],
      B = same.root.children[1].children[1]
    A.data.text = B.data.text = '超时'
    const a = A.data.uid,
      b = B.data.uid
    await open(same)
    await $('#search').fill('超时')
    assert.equal(await $('#hits button').count(), 2)
    await $('#hits button')
      .nth(1)
      .click()
    await wait()
    assert.equal(await $('#uid').innerText(), b)
    await node(b).dblclick()
    await $('#name').fill('B 的超时')
    await $('#memo').fill('仅修改 B\n原始证据')
    await click('#apply')
    await wait()
    await click('#undo')
    await wait()
    assert.equal(await $('#title').innerText(), '超时')
    await click('#redo')
    await wait()
    assert.equal(await $('#title').innerText(), 'B 的超时')
    const img = await page.screenshot({
      clip: { x: 0, y: 0, width: 90, height: 50 }
    })
    const addImg = async buffer => {
      await $('#picture').setInputFiles({
        name: 'img.png',
        mimeType: 'image/png',
        buffer
      })
      await wait()
    }
    await addImg(img)
    await click('#thumb')
    await page.keyboard.press('Escape')
    await node(a).click()
    await addImg(img)
    await click('#remove')
    await wait()
    await node(b).click()
    await addImg(Buffer.from('bad data'))
    assert.match(await $('#toast').innerText(), /损坏/)
    await click('#move')
    await $('#target').selectOption('system-CLOUD')
    await click('#apply')
    await wait()
    await page.evaluate(() => {
      let value = ''
      const handle = {
        name: 'copy.smm',
        getFile: async () => new File([value], 'copy.smm'),
        createWritable: async () => ({
          write: async s => {
            value = s
          },
          close: async () => {}
        })
      }
      window.exported = () => JSON.parse(value)
      window.showSaveFilePicker = async () => handle
      window.showOpenFilePicker = async () => [handle]
      window.change = () => {
        value = 'conflict'
      }
    })
    await click('#save')
    await wait()
    const doc = await page.evaluate(() => window.exported())
    assert.deepEqual(doc.root.children[0].children[0], A)
    const newB = doc.root.children[2].children.at(-1).data
    assert.equal(newB.uid, b)
    assert.equal(newB.note, '仅修改 B\n原始证据')
    assert.equal(Object.keys(doc.root.data.imgMap).length, 1)
    assert.equal(
      doc.root.data.imgMap[newB.image],
      'data:image/png;base64,' + img.toString('base64')
    )
    await click('#open')
    await wait()
    await node(b).click()
    assert.match(await $('#note').innerText(), /仅修改 B/)
    assert.equal(await $('#thumb').isVisible(), true)
    await page.evaluate(() => window.change())
    await click('#save')
    await page.waitForFunction(() => !document.querySelector('#save').disabled)
    assert.match(await $('#toast').innerText(), /外部/)
    console.log(
      'Same name editing, undo, redo, image dedup + invalid input, move, simulated disk roundtrip and conflict OK'
    )
    for (const perf of [0, 1]) {
      await page.goto(base + '/?perf=' + perf)
      await node('system-gw').waitFor()
      const t = Date.now()
      await open(thousand())
      await node('n1').waitFor()
      assert.equal(await count(), 10)
      const u = Date.now()
      await $('#search').fill('n999')
      await $('#search').press('Enter')
      await node('n999').waitFor()
      await wait()
      console.log({
        perf,
        loadIncludingWait: u - t,
        searchIncludingWait: Date.now() - u,
        visible: await count()
      })
      // Performance mode unmounts off-screen SVG groups. Keep the same 30-node logical expansion.
      assert.match(await $('#stats').innerText(), /^30 \/ 1000 /)
      if (!perf) assert.equal(await count(), 30)
      else assert.ok((await count()) <= 30)
      assert.ok(await node('n999').isVisible())
      assert.equal(await $('#uid').innerText(), 'n999')
      await click('#focus')
      await wait()
      const download = page.waitForEvent('download')
      await click('#more')
      await click('#export')
      const current = JSON.parse(
        fs.readFileSync(await (await download).path(), 'utf8')
      )
      assert.deepEqual(current.root, thousand().root)
    }
    await page.evaluate(async () => {
      const dir = await navigator.storage.getDirectory()
      const h = await dir.getFileHandle('roundtrip.smm', { create: true })
      window.showSaveFilePicker = async () => h
      window.showOpenFilePicker = async () => [h]
      window.readDisk = async () => JSON.parse(await (await h.getFile()).text())
    })
    await click('#save')
    await page.waitForFunction(() =>
      document.querySelector('#state').innerText.includes('已保存')
    )
    assert.deepEqual(
      (await page.evaluate(() => window.readDisk())).root,
      thousand().root
    )
    await click('#open')
    await wait()
    assert.equal(await count(), 10)
    console.log('Chrome sandbox file handle saved 1000 nodes and reopened OK')
    const forest = read('01-system.smm')
    forest.root.data.freeNodeTrees = [
      {
        data: { uid: 'other', text: '第二画布' },
        children: [{ data: { uid: 'leaf', text: '查找目标' }, children: [] }]
      }
    ]
    await open(forest)
    await $('#search').fill('leaf')
    await $('#search').press('Enter')
    await node('leaf').waitFor()
    await click('#focus')
    await wait()
    assert.equal(await count(), 1)
    await click('#back')
    await wait()
    assert.equal(await count(), 33)
    console.log('Free tree navigation OK')
    for (const [file, text] of [
      ['01-system.smm', 'port-device'],
      ['02-route.smm', '切回来源图']
    ]) {
      await page.goto('about:blank')
      await page.goto(
        base +
          '/editor/#/?fileURL=' +
          encodeURIComponent(base + '/maps/' + file)
      )
      await page.waitForTimeout(950)
      await page.waitForFunction(
        q => document.body.innerText.includes(q),
        text,
        { timeout: 4000 }
      )
      console.log('Original editor loaded ' + file)
    }
    assert.deepEqual(errors, [])
    console.log('Browser verification passed; no external requests')
  } catch (e) {
    console.error(e, errors)
    const p = browser.contexts()[0].pages()[0]
    await p.screenshot({ path: '.run/fail.png' })
    process.exitCode = 1
  } finally {
    await browser.close()
  }
})()
