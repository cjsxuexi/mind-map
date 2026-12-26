// Run against the local test instance with both configured SMM examples.
const { chromium } = require(require.resolve('playwright', {
  paths: [
    __dirname,
    __dirname + '/../../../mind-map/web',
    __dirname + '/../../../../mind-map/web'
  ]
}))
const assert = require('node:assert/strict')
const fs = require('node:fs')
const base = 'http://127.0.0.1:' + (process.env.MAP_PORT || '18088')
const { config, mapFiles } = require('./local-files.ts')
const { resolveWikiURI } = require('./map-uri.ts')
const read = name =>
  JSON.parse(fs.readFileSync(mapFiles(__dirname).get(name), 'utf8'))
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
    const system = read('01-system.smm')
    const links = system.root.data.mmMeta.edges
    const ids = system.root.children.flatMap(g =>
      g.children.map(n => n.data.uid)
    )
    assert.equal(await count(), 23)
    assert.equal(await $('#legend button').count(), 7)
    assert.equal(await $('.wire').count(), 26)
    assert.equal(await $('.wire[marker-start]').count(), 2)
    assert.equal(await $('.wire[stroke-dasharray]').count(), 2)
    const parallel = await $(
      '.wire[data-from="system-gw"][data-to="system-dev"]'
    ).evaluateAll(els => els.map(e => e.getAttribute('d')))
    assert.equal(new Set(parallel).size, 2)
    const labels = links.filter(edge => edge.label.trim())
    const keyOf = e => [e.from, e.to, e.label].join('|')
    const checkLabels = async (selector, expected) => {
      const actual = await $(selector).evaluateAll(list =>
        list.map(g =>
          [
            g.dataset.from,
            g.dataset.to,
            Array.from(g.querySelectorAll('tspan'), s => s.textContent).join(
              '\n'
            )
          ].join('|')
        )
      )
      assert.deepEqual(actual.sort(), expected.map(keyOf).sort())
    }
    await checkLabels('.edge-label', labels)
    assert.equal(
      await $('.edge-label')
        .filter({ hasText: 'HTTP / WS' })
        .count(),
      2
    )
    const graphOnly = async () => {
      assert.equal(await $('#views,#asGraph,#asTree,.smm-node').count(), 0)
      assert.equal(await $('.topology').count(), 1)
      for (const selector of [
        '#level',
        '#focus',
        '#isolate',
        '#add',
        '#duplicate',
        '#move',
        '#back'
      ])
        assert.equal(await $(selector).isVisible(), false, selector)
    }
    await graphOnly()
    const checkLayout = async () => {
      const issues = await $('#canvas').evaluate(canvas => {
        const problems = [],
          box = canvas.getBoundingClientRect()
        const elements = canvas.querySelectorAll(
          '.point text,.point .dot,.edge-label text'
        )
        const items = Array.from(elements, el => el.getBoundingClientRect())
        for (const [i, a] of items.entries()) {
          if (
            a.left < box.left ||
            a.right > box.right ||
            a.top < box.top ||
            a.bottom > box.bottom
          )
            problems.push(['clip', i])
          for (const [j, b] of items.slice(0, i).entries()) {
            if (
              a.left < b.right &&
              a.right > b.left &&
              a.top < b.bottom &&
              a.bottom > b.top
            )
              problems.push([
                'overlap',
                i,
                j,
                elements[i].textContent,
                elements[j].textContent
              ])
          }
        }
        return problems
      })
      assert.deepEqual(issues, [])
    }
    await checkLayout()
    await shot('full')
    const editableWire = $('.wire-hit[data-from="system-gw"][data-to="system-dev"]').first()
    await editableWire.dispatchEvent('click')
    await $('#dialog[open]').waitFor()
    assert.equal(await $('#caption').innerText(), '编辑关系')
    assert.ok((await $('#label').inputValue()).length > 0)
    await click('#cancel')
    await graphOnly()
    const invalid = structuredClone(system)
    invalid.root.data.mmMeta.edges[0].to = 'absent'
    await open(invalid)
    assert.match(await $('#toast').innerText(), /校验失败/)
    await $('#validation').waitFor()
    assert.match(await $('#validation-list').innerText(), /EDGE005/)
    assert.match(await $('#validation-list').innerText(), /关系终点不存在/)
    await click('#closeValidation')
    await graphOnly()
    await checkLabels('.edge-label', labels)
    assert.equal(await $('#state').innerText(), '本机示例')
    for (const id of ids) {
      const related = links.filter(e => e.from === id || e.to === id)
      const neighbors = new Set(
        related.map(e => (e.from === id ? e.to : e.from))
      )
      await node(id)
        .locator('.dot')
        .click()
      assert.equal(await $('#uid').innerText(), id)
      assert.equal(await $('.point.chosen').getAttribute('data-uid'), id)
      assert.deepEqual(
        new Set(
          await $('.point.near').evaluateAll(els => els.map(e => e.dataset.uid))
        ),
        neighbors
      )
      await checkLabels(
        '.edge-label.lit',
        related.filter(e => e.label)
      )
      assert.equal(
        await $('.edge-label.dim').count(),
        labels.length - related.filter(e => e.label).length
      )
      assert.equal(await $('.point.dim').count(), 22 - neighbors.size)
      assert.equal(await $('#relations .rel').count(), related.length)
      const seen = await $('.wire.lit').evaluateAll(els =>
        els.map(e => e.dataset.from + '>' + e.dataset.to)
      )
      assert.deepEqual(
        seen.sort(),
        related.map(e => e.from + '>' + e.to).sort()
      )
    }
    await $('#search').fill('system-gw')
    await $('#search').press('Enter')
    await wait()
    await shot('gw')
    assert.match(await $('#relations').innerText(), /StripPrefix=2/)
    await $('#relations .rel button')
      .filter({ hasText: 'port-device' })
      .first()
      .click()
    assert.equal(
      await $('.point.chosen').getAttribute('data-uid'),
      'system-dev'
    )
    await $('#canvas').click({ position: { x: 10, y: 10 } })
    assert.equal(await $('.dim').count(), 0)
    await click('#legend button[data-group="system-FE"]')
    assert.equal(await $('.point.chosen').count(), 2)
    await page.keyboard.press('Escape')
    assert.equal(await $('.point.chosen').count(), 0)
    await node('system-veh').press('Enter')
    assert.equal(await $('.wire.lit[marker-start]').count(), 1)
    await click('#resetGraph')
    const g = node('system-gw')
    const rect = await g.locator('.dot').boundingBox()
    const before = await g.getAttribute('transform')
    const ws = $('.edge-label[data-from="system-cloudweb"]')
    const originalPosition = await ws.getAttribute('transform')
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2)
    await page.mouse.down()
    await page.mouse.move(rect.x + 80, rect.y + 60, { steps: 4 })
    await page.mouse.up()
    assert.notEqual(await g.getAttribute('transform'), before)
    assert.notEqual(await ws.getAttribute('transform'), originalPosition)
    const scale = await $('#scale').innerText()
    await click('#plus')
    assert.notEqual(await $('#scale').innerText(), scale)
    await click('#fit')
    assert.equal(await g.getAttribute('transform'), before)
    assert.equal(await ws.getAttribute('transform'), originalPosition)
    assert.equal(await $('#state').innerText(), '本机示例')
    for (const [width, height] of [
      [1920, 1080],
      [390, 844],
      [1366, 768]
    ]) {
      await page.setViewportSize({ width, height })
      await wait()
      await checkLayout()
    }
    await graphOnly()
    console.log(
      'All 23 graph nodes, links, captions, highlighting, details, navigation, drag, zoom and layout OK'
    )
    await click('#network')
    await shot('network')
    assert.equal(await $('#graph g[role=button]').count(), 7)
    await $('#graph g')
      .filter({ hasText: 'port-device' })
      .first()
      .click()
    await shot('device')
    await page.keyboard.press('Escape')
    await $('#search').fill('system-dev')
    await $('#search').press('Enter')
    assert.match(await $('#note').innerText(), /17005/)
    await graphOnly()
    const downloading = page.waitForEvent('download')
    await click('#more')
    assert.equal(await $('#editor').isVisible(), false)
    assert.equal(await $('#legacy').isVisible(), false)
    await click('#export')
    const exportDoc = JSON.parse(
      fs.readFileSync(await (await downloading).path(), 'utf8')
    )
    assert.deepEqual(exportDoc, read('01-system.smm'))
    assert.equal(await count(), 23)
    assert.equal(await $('#state').innerText(), '本机示例')
    await click('#samples button:nth-child(2)')
    await node('route-H').waitFor()
    await wait()
    for (const selector of [
      '#level',
      '#focus',
      '#isolate',
      '#add',
      '#duplicate',
      '#move'
    ])
      assert.equal(await $(selector).isVisible(), true, selector)
    assert.equal(await $('.topology').count(), 0)
    await shot('route')
    assert.equal(await count(), 14)
    await node('route-H').click()
    assert.match(await $('#note').innerText(), /resolved/)
    await click('#focus')
    await wait()
    assert.ok((await count()) < 14)
    await click('#back')
    await wait()
    assert.equal(await count(), 14)
    await $('#level').selectOption('1')
    await wait()
    assert.ok((await count()) < 14)
    await $('#search').fill('route-H')
    await $('#search').press('Enter')
    await node('route-H').waitFor()
    await click('#back')
    await wait()
    assert.ok((await count()) < 14)
    await $('#level').selectOption('all')
    await wait()
    assert.equal(await count(), 14)
    console.log(
      'Both diagrams, directed neighborhood, fold/search, focus/export and return OK'
    )
    await node('route-H').click()
    await click('#move')
    await $('#target').selectOption('route-B')
    await click('#apply')
    await wait()
    assert.equal(await $('#uid').innerText(), 'route-H')
    assert.match(await $('#crumb').innerText(), /能核实地图版本？$/)
    await click('#undo')
    await wait()
    assert.match(await $('#crumb').innerText(), /两版一致？$/)
    assert.equal(await $('#state').innerText(), '本机示例')
    if (config(__dirname).wiki?.length) {
      const route = read('02-route.smm')
      const { indexMap } = await import('./model.mjs')
      const data = indexMap(route).get('route-H').node.data
      data.hyperlink = 'https://example.org/ordinary'
      data.wikiRefs[0].extra = 'keep'
      const second = system.root.data.wikiRefs[0]
      await open(route)
      await node('route-H').click()
      await click('.wiki-header button')
      await $('.wiki-results button').first().waitFor()
      await $('.wiki-picker input').fill(second.heading)
      await shot('wiki-picker')
      await $('.wiki-results button')
        .filter({ hasText: second.heading })
        .click()
      await $('.wiki-card').nth(1).waitFor()
      await click('#move')
      await $('#target').selectOption('route-B')
      await click('#apply')
      await page.evaluate(async () => {
        const dir = await navigator.storage.getDirectory()
        const handle = await dir.getFileHandle('wiki.smm', { create: true })
        window.showSaveFilePicker = async () => handle
        window.showOpenFilePicker = async () => [handle]
        window.wikiDisk = async () =>
          JSON.parse(await (await handle.getFile()).text())
      })
      await click('#save')
      await page.waitForFunction(() =>
        document.querySelector('#state').innerText.includes('已保存')
      )
      const disk = await page.evaluate(() => window.wikiDisk())
      const saved = indexMap(disk).get('route-H')
      assert.equal(saved.parent.data.uid, 'route-B')
      assert.deepEqual(saved.node.data.wikiRefs, [...data.wikiRefs, second])
      assert.equal(saved.node.data.hyperlink, data.hyperlink)
      await click('#open')
      await node('route-H').click()
      await wait()
      await shot('wiki-pair')
      for (const [i, ref] of saved.node.data.wikiRefs.entries()) {
        await $('.wiki-open').nth(i).click()
        await $('.wiki-dialog article').waitFor()
        assert.equal(
          await $('.wiki-dialog article > :first-child').innerText(),
          ref.heading
        )
        assert.ok(
          (await $('.wiki-dialog small').innerText()).includes(ref.path)
        )
        assert.equal(await $('.wiki-dialog article img').count(), 0)
        for (const a of await $('.wiki-dialog article a').all())
          assert.ok((await a.getAttribute('href')).startsWith('?map='))
        await page.keyboard.press('Escape')
      }
      await $('.wiki-actions button[title^="移除"]').last().click()
      assert.equal(await $('.wiki-card').count(), 1)
      await click('#undo')
      assert.equal(await $('.wiki-card').count(), 2)
      await page.route('**/wiki', r => r.abort())
      await $('.wiki-open').first().click()
      await $('.wiki-message').filter({ hasText: '离线' }).waitFor()
      assert.equal(await $('.wiki-dialog article').count(), 0)
      await page.keyboard.press('Escape')
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async text => {
              window.copied = text
            }
          }
        })
      })
      await $('.wiki-actions button[title^="复制"]').last().click()
      assert.equal(
        await page.evaluate(() => window.copied),
        '[[' + second.path + '#' + second.heading + ']]'
      )
      await page.unroute('**/wiki')
      console.log(
        'Wiki search, two exact sections, move, save/reopen, remove/undo and offline copy OK'
      )
    }
    const literal = read('01-system.smm')
    literal.root.data.mmMeta.edges[0].label = '<b>literal</b>'
    literal.root.data.mmMeta.edges[1].label = '   '
    await open(literal)
    await checkLabels(
      '.edge-label',
      literal.root.data.mmMeta.edges.filter(e => e.label.trim())
    )
    assert.equal(await $('.edge-label b').count(), 0)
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
    await node(b)
      .locator('.dot')
      .dblclick()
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
    await node(a)
      .locator('.dot')
      .click()
    await addImg(img)
    await click('#remove')
    await wait()
    await node(b)
      .locator('.dot')
      .click()
    await addImg(Buffer.from('bad data'))
    assert.match(await $('#toast').innerText(), /损坏/)
    await graphOnly()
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
    const newB = doc.root.children[1].children[1].data
    assert.deepEqual(doc.root.data.mmMeta.edges, links)
    assert.equal(newB.uid, b)
    assert.equal(newB.note, '仅修改 B\n原始证据')
    assert.equal(Object.keys(doc.root.data.imgMap).length, 1)
    assert.equal(
      doc.root.data.imgMap[newB.image],
      'data:image/png;base64,' + img.toString('base64')
    )
    await click('#open')
    await wait()
    await node(b)
      .locator('.dot')
      .click()
    await graphOnly()
    await checkLabels('.edge-label', labels)
    assert.match(await $('#note').innerText(), /仅修改 B/)
    assert.equal(await $('#thumb').isVisible(), true)
    await page.evaluate(() => window.change())
    await click('#save')
    await page.waitForFunction(() => !document.querySelector('#save').disabled)
    assert.match(await $('#toast').innerText(), /外部/)
    console.log(
      'Same name editing, undo, redo, image dedup + invalid input, simulated disk roundtrip and conflict OK'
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
    for (const [file, first, second] of [
      ['01-system.smm', 'system-gw', 'system-dev'],
      ['02-route.smm', 'route-E', 'route-F']
    ]) {
      await page.goto(base + '/?map=' + file)
      await node(first).waitFor()
      if (file === '02-route.smm') {
        const reopen = async value => {
          await $('#file').setInputFiles({
            name: file,
            mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify(value))
          })
          await wait()
        }
        const copy = read(file)
        copy.root.data.text = '同名副本'
        await reopen(copy)
        await click('#mapLink')
        await $('#toast').filter({ hasText: '同名导图不一致' }).waitFor()
        assert.equal(await $('.map-link-dialog').count(), 0)
        await reopen(read(file))
      }
      if (file === '01-system.smm') await node(first).locator('.dot').click()
      else await node(first).click()
      await click('#mapLink')
      const link = async () => {
        const md = await $('.map-link-dialog textarea').inputValue()
        const uri = md.slice(md.lastIndexOf('](') + 2, -1)
        assert.ok(uri.startsWith('wiki-smm://open?map='))
        assert.ok(!md.includes(base))
        return uri
      }
      const single = await link()
      assert.deepEqual(new URL(single).searchParams.getAll('uid'), [first])
      await $('.map-link-dialog input[type=search]').fill(second)
      await $('.map-choices input').check()
      const pair = await link()
      await page.evaluate(() =>
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async text => {
              window.copied = text
            }
          }
        })
      )
      await click('.map-link-dialog .primary')
      assert.ok(
        (await page.evaluate(() => window.copied)).endsWith('](' + pair + ')')
      )
      await page.goto(resolveWikiURI(pair, base))
      await $('#canvas .wiki-target').nth(1).waitFor()
      assert.equal(await $('#uid').innerText(), first)
      await click('[data-target="' + second + '"]')
      await wait()
      assert.equal(await $('#uid').innerText(), second)
      assert.equal(await $('#canvas .wiki-target').count(), 2)
      assert.equal(await $('#state').innerText(), '本机示例')
      await shot('targets-' + first)
      await click('#linkTargets > button')
      assert.equal(await $('#canvas .wiki-target').count(), 0)
      await page.goto(resolveWikiURI(single, base))
      await $('#canvas .wiki-target').waitFor()
      assert.equal(await $('#uid').innerText(), first)
      await click('#mapLink')
      await click('.map-summary button')
      const whole = await link()
      await page.goto(resolveWikiURI(whole, base))
      await node(first).waitFor()
      assert.equal(await $('#linkTargets').isVisible(), false)
      assert.equal(await $('#uid').innerText(), read(file).root.data.uid)
      await page.goto(resolveWikiURI(pair + '&uid=missing', base))
      await $('.link-error').waitFor()
      assert.equal(await count(), 0)
    }
    console.log(
      'Markdown links open whole diagrams, one or multiple nodes; stale targets refused'
    )
    await page.goto(base + '/editor/#/')
    await node('system-gw').waitFor()
    assert.equal(await $('.topology').count(), 1)
    assert.equal(await $('#views,#asGraph,#asTree,.smm-node').count(), 0)
    console.log('Workbench editor loaded with the same graph view')
    for (const [file, text] of [
      ['01-system.smm', 'port-device'],
      ['02-route.smm', '切回来源图']
    ]) {
      await page.goto('about:blank')
      await page.goto(
        base +
          '/editor-classic/#/?fileURL=' +
          encodeURIComponent(base + '/maps/' + file)
      )
      await page.waitForTimeout(950)
      await page.waitForFunction(
        q => document.body.innerText.includes(q),
        text,
        { timeout: 4000 }
      )
      console.log('Classic editor loaded ' + file)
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
