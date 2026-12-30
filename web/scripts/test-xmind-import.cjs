// Run: node scripts/test-xmind-import.cjs [input.xmind [output.smm]]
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

// Duplicate IDs across sheets must resolve to the right endpoints after the
// main canvas is chosen. The missing ID on the detached topic needs a UID too.
const file = 'file:/D:/notes/a%20b.txt#原文'
const web = 'https://example.org/path'
const markers = ['priority-1', 'flag-red', 'custom-1']
function metadataFixture(format) {
  if (format === 'xml') return `<xmap-content xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:xhtml="http://www.w3.org/1999/xhtml">
    <sheet><topic id="main"><title>主图</title>
      <children>
        <topics type="attached">
          <topic id="local" xlink:href="${file}"><title/>
            <marker-refs>${markers.map(id => `<marker-ref marker-id="${id}"/>`).join('')}</marker-refs>
          </topic>
          <topic id="web" xlink:href="${web}"><title>网页</title></topic>
        </topics>
        <topics type="detached"><topic><title>自由主题</title></topic></topics>
        <topics type="summary">
          <topic id="simple"><title>单项</title></topic>
          <topic id="group"><title>分组</title>
            <children><topics type="attached"><topic id="detail"><title>详情</title>
              <xhtml:img xhtml:src="xap:attachments/image.png"/>
            </topic></topics></children>
          </topic>
          <topic id="noted"><title>说明</title><notes><plain>概要备注</plain></notes></topic>
        </topics>
      </children>
      <summaries>
        <summary topic-id="simple" range="(1,1)"/>
        <summary topic-id="group" range="(0,1)"/>
        <summary topic-id="noted" range="(0,0)"/>
      </summaries>
    </topic><relationships>
      <relationship id="r1" end1="local" end2="web"><title>区别</title></relationship>
      <relationship id="r3" end1="web" end2="detail"/>
    </relationships></sheet>
    <sheet><topic id="other"><title>副图</title>
      <children><topics type="attached"><topic id="local"/></topics></children>
    </topic><relationships><relationship id="r2" end1="other" end2="local"><title>关联</title></relationship></relationships></sheet>
  </xmap-content>`
  return JSON.stringify([{
    rootTopic: { id: 'other', title: '副图', children: { attached: [{ id: 'local' }] } },
    relationships: [{ id: 'r2', end1Id: 'other', end2Id: 'local', title: '关联' }]
  }, {
    rootTopic: {
      id: 'main', title: '主图',
      children: {
        attached: [
          { id: 'local', title: '', href: file, markers: markers.map(markerId => ({ markerId })) },
          { id: 'web', title: '网页', href: web }
        ],
        detached: [{ title: '自由主题' }],
        summary: [
          { id: 'simple', title: '单项' },
          { id: 'group', title: '分组', children: { attached: [
            { id: 'detail', title: '详情', image: { src: 'xap:attachments/image.png' } }
          ] } },
          { id: 'noted', title: '说明', notes: { plain: { content: '概要备注' } } }
        ]
      },
      summaries: [
        { topicId: 'simple', range: '(1,1)' },
        { topicId: 'group', range: '(0,1)' },
        { topicId: 'noted', range: '(0,0)' }
      ]
    },
    relationships: [
      { id: 'r1', end1Id: 'local', end2Id: 'web', title: '区别' },
      { id: 'r3', end1Id: 'web', end2Id: 'detail' }
    ]
  }])
}

async function testMetadata(page, format) {
  const result = await page.evaluate(async ({ format, content }) => {
    const png = document.createElement('canvas').toDataURL()
    const fixture = new JSZip()
    fixture.file('content.' + format, content)
    fixture.file('attachments/image.png', png.split(',')[1], { base64: true })
    const input = await fixture.generateAsync({ type: 'arraybuffer' })
    const imported = await xmind.parseXmindFile(input, sheets => sheets[1])
    const render = async data => {
      const map = new MindMap({ el: document.getElementById('map'), data })
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Render timeout')), 5000)
        map.on('node_tree_render_end', () => { clearTimeout(timer); resolve() })
      })
      return map
    }
    const first = await render(imported)
    const saved = await (await fetch(await first.doExport.smm('test', true))).json()
    first.destroy()
    const second = await render(saved.root)
    const reopened = second.getData()
    const labels = second.associativeLine.lineList.map(line => line[2].node.textContent)
    const links = Array.from(document.querySelectorAll('svg a'), a => a.href.baseVal)
    second.destroy()
    return { imported, reopened, png, labels, links, errors: validateMap(saved).errors }
  }, { format, content: metadataFixture(format) })
  assert.deepEqual(result.errors, [], format + ' SMM validation')
  assert.deepEqual(result.labels.sort(), ['', '关联', '区别'])
  assert.deepEqual(result.links, [web], format + ' clickable links')
  const verify = root => {
    const [local, external, detached, group, noted] = root.children
    const [other] = root.data.freeNodeTrees
    assert.equal(root.children.length, 5)
    assert.equal(root.data.uid, 'main')
    assert.equal(local.data.xmindId, 'local')
    assert.equal(local.data.xmindHref, file)
    assert.equal(local.data.hyperlink, undefined)
    assert.deepEqual(local.data.xmindMarkers, markers)
    assert.equal(local.data.xmindOriginalText, '')
    assert.ok(local.data.text.trim())
    assert.equal(external.data.xmindHref, web)
    assert.equal(external.data.hyperlink, web)
    assert.equal(detached.data.text, '自由主题')
    assert.equal(group.data.text, '分组')
    const detail = group.children[0].data
    assert.equal(detail.text, '详情')
    assert.equal(root.data.imgMap?.[detail.image] || detail.image, result.png)
    assert.equal(noted.data.note, '概要备注')
    assert.equal(local.data.generalization[0].text, '说明')
    assert.equal(root.data.generalization[0].text, '分组')
    assert.deepEqual(root.data.generalization[0].range, [0, 1])
    assert.equal(external.data.generalization[0].text, '单项')
    assert.equal(external.data.generalization[0].range, null)
    assert.equal(other.children[0].data.xmindId, 'local')
    assert.equal(other.children[0].data.xmindOriginalText, '')
    assert.ok(other.children[0].data.text.trim())
    const { formatVersion, mapId, edges } = root.data.mmMeta
    assert.equal(formatVersion, 1)
    assert.ok(mapId)
    assert.equal(edges.length, 3)
    assert.equal(new Set(edges.map(edge => edge.edgeId)).size, 3)
    for (const [from, to, label] of [
      [local, external, '区别'],
      [other, other.children[0], '关联'],
      [external, group.children[0], '']
    ]) {
      const edge = edges.find(edge => edge.label === label)
      assert.ok(edge.edgeId)
      assert.equal(edge.kind, '-->')
      assert.equal(edge.from, from.data.uid)
      assert.equal(edge.to, to.data.uid)
      assert.deepEqual(from.data.associativeLineTargets, [to.data.uid])
      if (label) assert.equal(from.data.associativeLineText[to.data.uid], label)
    }
    const ids = [root, ...root.children, group.children[0], other, other.children[0]]
      .flatMap(({ data }) => [data.uid, ...data.generalization.map(item => item.uid)])
    assert.ok(ids.every(uid => typeof uid === 'string' && uid.trim()))
    assert.equal(new Set(ids).size, ids.length)
    return { ids, mapId, edges }
  }
  assert.deepEqual(verify(result.reopened), verify(result.imported), format + ' IDs after SMM reopen')
}

async function main() {
  const input = process.argv[2]
  const buffer = input ? fs.readFileSync(input) : await new JSZip()
    .file('content.xml', '<xmap-content><sheet><topic><title>Root</title><notes><plain>Sample</plain></notes></topic></sheet></xmap-content>')
    .generateAsync({ type: 'nodebuffer' })
  const zip = await JSZip.loadAsync(buffer)
  const find = (list, name) => (list || []).find(e => e.name === name)
  const expected = []
  const endpoints = new Set()
  async function expectImage(record, src, width, height) {
    record.image = await zip.file(src.replace(/^xap:\/*/, '')).async('base64')
    if (width && height) record.size = { width: +width, height: +height }
  }
  async function walkModern(topic, parent = []) {
    const nodePath = [...parent, topic.title || '']
    const record = {
      path: nodePath, id: topic.id, href: topic.href,
      markers: (topic.markers || []).map(marker => marker.markerId || marker),
      note: topic.notes?.realHTML?.content || topic.notes?.plain?.content || ''
    }
    if (topic.image) await expectImage(record, topic.image.src, topic.image.width, topic.image.height)
    expected.push(record)
    for (const type of ['attached', 'detached', 'summary']) {
      for (const child of topic.children?.[type] || []) {
        if (type === 'summary' && !child.href && !child.notes && !child.image &&
          !child.labels?.length && !child.markers?.length && !child.children && !endpoints.has(child.id)) continue
        await walkModern(child, nodePath)
      }
    }
  }
  async function walk(topic, parent = []) {
    const title = find(topic.elements, 'title')
    const text = title && title.elements ? title.elements.map(e => e.text || e.cdata || '').join('') : ''
    const nodePath = [...parent, text]
    const image = find(topic.elements, 'xhtml:img')
    const refs = find(topic.elements, 'marker-refs')?.elements || []
    const record = {
      path: nodePath, id: topic.attributes?.id, href: topic.attributes?.['xlink:href'],
      markers: refs.filter(e => e.name === 'marker-ref').map(e => e.attributes['marker-id'])
    }
    const notes = find(topic.elements, 'notes')
    const plain = notes && find(notes.elements, 'plain')
    // The original plain string is the reference, including whitespace and line breaks.
    if (plain && plain.elements) {
      record.note = plain.elements.map(e => e.text || e.cdata || '').join('')
    }
    if (!notes) record.note = ''
    if (image) {
      const attrs = image.attributes
      await expectImage(record, attrs['xhtml:src'], attrs['svg:width'], attrs['svg:height'])
    }
    expected.push(record)
    const children = find(topic.elements, 'children')
    for (const type of ['attached', 'detached', 'summary']) {
      const group = children && (children.elements || []).find(e => e.attributes && e.attributes.type === type)
      for (const child of (group && group.elements) || []) {
        if (child.name !== 'topic') continue
        if (type === 'summary' && !child.attributes?.['xlink:href'] &&
          !child.elements?.some(e => ['notes', 'xhtml:img', 'labels', 'marker-refs', 'children'].includes(e.name)) &&
          !endpoints.has(child.attributes?.id)) continue
        await walk(child, nodePath)
      }
    }
  }
  if (zip.file('content.json')) {
    const sheets = JSON.parse(await zip.file('content.json').async('string'))
    for (const sheet of sheets) {
      endpoints.clear()
      for (const relation of sheet.relationships || []) {
        endpoints.add(relation.end1Id || relation.end1)
        endpoints.add(relation.end2Id || relation.end2)
      }
      await walkModern(sheet.rootTopic)
    }
  } else {
    const source = await (zip.file('content.xml') || zip.file('/content.xml')).async('string')
    const document = xml.xml2js(source.replace(/\r\n?/g, '\n'), { captureSpacesBetweenElements: true })
    const sheets = find(document.elements, 'xmap-content').elements.filter(e => e.name === 'sheet')
    for (const sheet of sheets) {
      endpoints.clear()
      for (const relation of find(sheet.elements, 'relationships')?.elements || []) {
        if (relation.name !== 'relationship') continue
        endpoints.add(relation.attributes.end1)
        endpoints.add(relation.attributes.end2)
      }
      await walk(find(sheet.elements, 'topic'))
    }
  }
  const repo = path.resolve(__dirname, '../..')
  const bundle = await esbuild.build({
    stdin: {
      contents: `import MindMap from './simple-mind-map/index.js';
        import Export from './simple-mind-map/src/plugins/Export.js';
        import Storage from './simple-mind-map/src/plugins/NodeBase64ImageStorage.js';
        import AssociativeLine from './simple-mind-map/src/plugins/AssociativeLine.js';
        import { validateMap } from './web/local/validator.ts';
        import xmind from './simple-mind-map/src/parse/xmind.js';
        import JSZip from './simple-mind-map/node_modules/jszip';
        MindMap.usePlugin(Export).usePlugin(Storage).usePlugin(AssociativeLine);
        Object.assign(window, { MindMap, xmind, JSZip, validateMap });`,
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
    await testMetadata(page, 'xml')
    await testMetadata(page, 'json')
    const edgeCases = await page.evaluate(async () => {
      const root = await xmind.transformXmind(JSON.stringify([{
        rootTopic: {
          id: 'root', title: '<bean>', href: 'javascript:void(0)',
          children: {
            attached: [{ id: 'leaf', title: '子节点' }],
            summary: [{ id: 's', title: '作为端点的概要' }]
          },
          summaries: [{ topicId: 's', range: '(0,0)' }]
        },
        relationships: [
          { id: 'edge', end1Id: 's', end2Id: 'leaf', title: '一' },
          { id: 'edge', end1Id: 's', end2Id: 'leaf', title: '二' },
          { id: 'orphan', end1Id: 'leaf', end2Id: 'missing' }
        ]
      }]))
      return { root, errors: validateMap({ root }).errors }
    })
    assert.deepEqual(edgeCases.errors, [])
    const { data, children } = edgeCases.root
    assert.equal(data.text, '<bean>')
    assert.equal(data.hyperlink, undefined)
    assert.equal(data.xmindHref, 'javascript:void(0)')
    assert.equal(children[1].data.uid, 's')
    assert.deepEqual(children[1].data.associativeLineTargets, ['leaf'])
    assert.deepEqual(data.mmMeta.edges.map(edge => edge.label), ['一', '二'])
    assert.equal(new Set(data.mmMeta.edges.map(edge => edge.edgeId)).size, 2)
    assert.equal(data.mmMeta.xmindUnresolvedRelationships[0].id, 'orphan')
    const result = await page.evaluate(async expected => {
      const check = (ok, message) => { if (!ok) throw new Error(message) }
      const input = await (await fetch('/input')).arrayBuffer()
      const tree = await xmind.parseXmindFile(input)
      const flat = root => {
        const rows = []
        const visit = (node, parent = []) => {
          const path = [...parent, node.data.xmindOriginalText ?? node.data.text]
          rows.push({ node, path })
          ;(node.children || []).forEach(child => visit(child, path))
        }
        visit(root)
        for (const other of root.data.freeNodeTrees || []) visit(other)
        return rows
      }
      const rows = flat(tree)
      const checkData = (node, target, i, stage) => {
        if (target.id) check(node.data.xmindId === target.id, stage + ' ID mismatch at ' + i)
        if (target.href) check(node.data.xmindHref === target.href, stage + ' link mismatch at ' + i)
        check(JSON.stringify(node.data.xmindMarkers || []) === JSON.stringify(target.markers), stage + ' marker mismatch at ' + i)
        if (target.note !== undefined) {
          check((node.data.note || '') === target.note, stage + ' note mismatch at ' + i)
        }
      }
      check(rows.length === expected.length, 'Node count mismatch')
      for (let i = 0; i < rows.length; i++) {
        const { node, path } = rows[i], target = expected[i]
        check(JSON.stringify(path) === JSON.stringify(target.path), 'Text/path mismatch at ' + i)
        checkData(node, target, i, 'Import')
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
        check(node.data.uid === rows[i].node.data.uid, 'UID changed at ' + i)
        checkData(node, expected[i], i, 'Reopen')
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
      return { nodes: rows.length, notes, images: images.length, svgImages, saved, regressionCases: 11 }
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
