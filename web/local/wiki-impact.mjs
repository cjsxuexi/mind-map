import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { config, mapFiles } from './local-files.ts'
import { prepare, rows, meta } from './model.mjs'
import { impactWiki, snapshotWiki } from './wiki-impact.ts'

const dir = import.meta.dirname
const store = path.join(dir, '.run/wiki-snapshots.json')

function fail(message) {
  throw Error(message)
}

function inputMaps(names) {
  const available = mapFiles(dir)
  const selected = names.length ? names : [...available.keys()]
  if (!selected.length) fail('没有可检查的 .smm 文件')
  const bindings = []
  for (const name of selected) {
    const file = available.get(name)
    if (!file) fail('未登记的导图别名：' + name)
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    const doc = prepare(parsed).doc
    const mapId = meta(doc)?.mapId
    if (typeof mapId !== 'string' || !mapId)
      fail('导图缺少稳定 mapId：' + name)
    for (const { node, uid } of rows(doc)) {
      for (const ref of Array.isArray(node.data.wikiRefs) ? node.data.wikiRefs : [])
        bindings.push({ mapId, nodeUid: uid, ref })
    }
  }
  return bindings
}

export function run(argv) {
  const [action, ...names] = argv
  if (!['snapshot', 'impact'].includes(action))
    fail('用法：node wiki-impact.mjs snapshot|impact [导图别名.smm ...]')
  const bindings = inputMaps(names)
  const result =
    action === 'snapshot'
      ? snapshotWiki(config(dir).wiki, bindings, store)
      : impactWiki(config(dir).wiki, bindings, store)
  return result
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(run(process.argv.slice(2)), null, 2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
