// Run: node scripts/test-xmind-import.cjs input.xmind [output.smm]
// Requires npm install in web and simple-mind-map, plus Playwright's Chromium
// or CHROME_PATH pointing to a locally installed Chrome/Edge executable.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const esbuild = require('esbuild')
const { chromium } = require('playwright')
const JSZip = require('../../simple-mind-map/node_modules/jszip')
const xml = require('../../simple-mind-map/node_modules/xml-js')

async function main() {
  const input = process.argv[2]
  assert(input, 'Pass an XMind input file')
  const buffer = fs.readFileSync(input)
  const zip = await JSZip.loadAsync(buffer)
  const source = await zip.file('content.xml').async('string')
  const document = xml.xml2js(source.replace(/\r\n?/g, '\n'))
  const find = (list, name) => (list || []).find(e => e.name === name)
  const root = find(find(document.elements, 'xmap-content').elements, 'sheet')
  const expected = []
  async function walk(topic, parent = []) {
    const title = find(topic.elements, 'title')
    const text = title && title.elements ? title.elements.map(e => e.text || e.cdata || '').join('') : ''
    const nodePath = [...parent, text]
    const image = find(topic.elements, 'xhtml:img')
    const record = { path: nodePath }
    const notes = find(topic.elements, 'notes')
    const plain = notes && find(notes.elements, 'plain')
    // The original plain string is the reference, including whitespace and line breaks.
    if (plain && plain.elements) {
      record.note = plain.elements.map(e => e.text || e.cdata || '').join('')
    }
    if (!notes) record.note = ''
    if (image) {
      const attrs = image.attributes
      const bytes = await zip.file(attrs['xhtml:src'].replace(/^xap:/, '')).async('base64')
      record.image = bytes
      if (attrs['svg:width'] && attrs['svg:height']) {
        record.size = { width: +attrs['svg:width'], height: +attrs['svg:height'] }
      }
    }
    expected.push(record)
    const children = find(topic.elements, 'children')
    for (const type of ['attached', 'detached']) {
      const group = children && (children.elements || []).find(e => e.attributes && e.attributes.type === type)
      for (const child of (group && group.elements) || []) await walk(child, nodePath)
    }
  }
  await walk(find(root.elements, 'topic'))
  const repo = path.resolve(__dirname, '../..')
  const bundle = await esbuild.build({
    stdin: {
      contents: `import MindMap from './simple-mind-map/index.js';
        import Export from './simple-mind-map/src/plugins/Export.js';
        import Storage from './simple-mind-map/src/plugins/NodeBase64ImageStorage.js';
        import xmind from './simple-mind-map/src/parse/xmind.js';
        import JSZip from './simple-mind-map/node_modules/jszip';
        MindMap.usePlugin(Export).usePlugin(Storage);
        Object.assign(window, { MindMap, xmind, JSZip });`,
      resolveDir: repo
    }, bundle: true, write: false, platform: 'browser'
  })
  const server = http.createServer((req, res) => {
    if (req.url === '/input') { res.end(buffer); return }
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end('<div id="map" style="width:1500px;height:1000px"></div>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) })
    const page = await browser.newPage({ viewport: { width: 1520, height: 1020 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`http://127.0.0.1:${server.address().port}`)
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    const result = await page.evaluate(async expected => {
      const check = (ok, message) => { if (!ok) throw new Error(message) }
      const input = await (await fetch('/input')).arrayBuffer()
      const tree = await xmind.parseXmindFile(input)
      const flat = root => {
        const rows = []
        const visit = (node, parent = []) => {
          const path = [...parent, node.data.text]
          rows.push({ node, path })
          ;(node.children || []).forEach(child => visit(child, path))
        }
        visit(root)
        return rows
      }
      const rows = flat(tree)
      const checkNote = (node, target, i, stage) => {
        if (target.note !== undefined) {
          check((node.data.note || '') === target.note, stage + ' note mismatch at ' + i)
        }
      }
      check(rows.length === expected.length, 'Node count mismatch')
      for (let i = 0; i < rows.length; i++) {
        const { node, path } = rows[i], target = expected[i]
        check(JSON.stringify(path) === JSON.stringify(target.path), 'Text/path mismatch at ' + i)
        checkNote(node, target, i, 'Import')
        if (target.image) {
          check(node.data.image.split(',')[1] === target.image, 'Image bytes mismatch at ' + i)
          check(node.data.imageSize.width > 0 && node.data.imageSize.height > 0, 'Invalid size')
          if (target.size) check(JSON.stringify(node.data.imageSize) === JSON.stringify(target.size), 'Display size mismatch')
        } else check(!node.data.image, 'Unexpected image')
      }
      const images = rows.filter(r => r.node.data.image)
      for (const { node } of images) {
        const image = new Image()
        image.src = node.data.image
        await image.decode()
        check(image.naturalWidth > 0, 'Image decode failed')
      }
      window.map = new MindMap({ el: document.getElementById('map'), data: tree })
      await new Promise(resolve => setTimeout(resolve, 1000))
      const exported = await map.doExport.smm('fixed', true)
      const saved = await (await fetch(exported)).text()
      const reopened = JSON.parse(saved)
      const reopenedTree = reopened.root || reopened
      map.destroy()
      window.map = new MindMap({ el: document.getElementById('map'), data: reopenedTree })
      await new Promise(resolve => setTimeout(resolve, 1000))
      const reopenedRows = flat(map.getData())
      const imageMap = map.getData().data.imgMap || {}
      check(reopenedRows.length === expected.length, 'Reopen lost nodes')
      for (let i = 0; i < reopenedRows.length; i++) {
        const { node, path } = reopenedRows[i]
        check(JSON.stringify(path) === JSON.stringify(expected[i].path), 'Reopen changed paths')
        checkNote(node, expected[i], i, 'Reopen')
        if (expected[i].image) {
          const url = imageMap[node.data.image] || node.data.image
          check(url.split(',')[1] === expected[i].image, 'Reopen lost image')
          const image = new Image(); image.src = url; await image.decode()
        }
      }
      const svgImages = document.querySelectorAll('svg image').length
      check(svgImages === images.length, 'Rendered SVG image count mismatch: ' + svgImages)
      const notes = rows.filter(r => r.node.data.note).length
      check(document.querySelectorAll('.smm-node-note').length === notes, 'Rendered note count mismatch')
      // Regression cases: detached-only parent, PNG case, missing/partial size,
      // missing attachment rejection, modern JSON and multi-canvas selection.
      // Keep the image fixtures runnable with a notes-only input.
      const png = images.length
        ? images[0].node.data.image.split(',')[1]
        : document.createElement('canvas').toDataURL().split(',')[1]
      const fixture = new JSZip()
      fixture.file('attachments/test.PNG', png, { base64: true })
      fixture.file('content.xml', '<xmap-content xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:svg="http://www.w3.org/2000/svg"><sheet><topic><title>Root</title><children><topics type="detached"><topic><title>Detached</title><xhtml:img xhtml:src="xap:attachments/test.PNG" svg:width="120"/></topic></topics></children></topic></sheet></xmap-content>')
      const legacy = await xmind.parseXmindFile(await fixture.generateAsync({ type: 'arraybuffer' }))
      check(legacy.children[0].data.text === 'Detached', 'Detached-only group lost')
      check(legacy.children[0].data.imageSize.width === 120 && legacy.children[0].data.imageSize.height > 0, 'Partial size failed')
      fixture.remove('attachments/test.PNG')
      let rejected = false
      try { await xmind.parseXmindFile(await fixture.generateAsync({ type: 'arraybuffer' })) } catch (error) { rejected = /attachment missing/.test(error.message) }
      check(rejected, 'Missing image was silently dropped')
      const modern = new JSZip()
      modern.file('resources/test.png', png, { base64: true })
      modern.file('content.json', JSON.stringify([{ rootTopic: { title: 'Unused' } }, { rootTopic: { title: 'Modern', image: { src: 'xap:resources/test.png', width: 120, height: 80 } } }]))
      const modernTree = await xmind.parseXmindFile(await modern.generateAsync({ type: 'arraybuffer' }), sheets => sheets[1])
      check(modernTree.data.text === 'Modern' && modernTree.data.image.split(',')[1] === png, 'Modern import regression')
      check(modernTree.data.freeNodeTrees[0].data.text === 'Unused', 'Unselected modern sheet lost')
      // Merge regression: every legacy sheet must await its images and preserve detached topics.
      fixture.file('attachments/test.PNG', png, { base64: true })
      const legacyXml = await fixture.file('content.xml').async('string')
      fixture.file('content.xml', legacyXml.replace('</xmap-content>', '<sheet><topic><title>Second</title><xhtml:img xhtml:src="xap:attachments/test.PNG"/></topic></sheet></xmap-content>'))
      const multiLegacy = await xmind.parseXmindFile(await fixture.generateAsync({ type: 'arraybuffer' }))
      check(multiLegacy.children[0].data.image.split(',')[1] === png, 'First legacy sheet lost detached image')
      const second = multiLegacy.data.freeNodeTrees[0]
      check(second.data.text === 'Second' && second.data.image.split(',')[1] === png, 'Second legacy sheet lost image')
      // XMind export/reimport must preserve all roots and image bytes, including imgMap references.
      second.data.image = 'stored-image'
      multiLegacy.data.imgMap = { 'stored-image': 'data:image/png;base64,' + png }
      const roundtripBlob = await xmind.transformToXmind(multiLegacy, 'Multi')
      const roundtrip = await xmind.parseXmindFile(await roundtripBlob.arrayBuffer())
      check(roundtrip.children[0].data.image.split(',')[1] === png, 'XMind roundtrip lost primary image')
      check(roundtrip.data.freeNodeTrees[0].data.image.split(',')[1] === png, 'XMind roundtrip lost secondary image')
      // Display recovered detached branch in the screenshot when present.
      const branch = rows.find(r => r.node.data.text === 'math function')
      if (branch) {
        map.destroy()
        window.map = new MindMap({ el: document.getElementById('map'), data: branch.node })
        await new Promise(resolve => setTimeout(resolve, 500))
        map.view.fit()
      }
      return { nodes: rows.length, notes, images: images.length, svgImages, saved, regressionCases: 8 }
    }, expected)
    assert.deepEqual(errors, [], 'Browser errors')
    if (process.argv[3]) {
      // Exclusive creation protects previous files and user edits.
      fs.writeFileSync(process.argv[3], result.saved, { flag: 'wx' })
      await page.screenshot({ path: process.argv[3] + '.png' })
    }
    delete result.saved
    console.log(JSON.stringify({ input, ...result }, null, 2))
  } finally {
    if (browser) await browser.close()
    await new Promise(resolve => server.close(resolve))
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
