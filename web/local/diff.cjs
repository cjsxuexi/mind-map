#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const { compareMaps, kindName } = require('./diff.ts')
const { readGitMap } = require('./git-source.ts')
const { config, mapFiles } = require('./local-files.ts')

const args = process.argv.slice(2)
const jsonOutput = args.includes('--json')
const valueOf = flag => {
  const index = args.indexOf(flag)
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--')
    ? args[index + 1]
    : undefined
}
const usage = '用法：node diff.cjs <baseline.smm> <current.smm> [--json] 或 node diff.cjs --map <alias> --from <ref> --to <ref> [--config-dir <dir>] [--json]'

function readFile(file) {
  return JSON.parse(fs.readFileSync(path.resolve(file), 'utf8').replace(/^\uFEFF/, ''))
}

function sourcePair() {
  const map = valueOf('--map')
  if (map) {
    const from = valueOf('--from')
    const to = valueOf('--to')
    if (!from || !to) throw Error(usage)
    const dir = path.resolve(valueOf('--config-dir') || __dirname)
    const file = mapFiles(dir).get(map)
    if (!file) throw Error('未找到登记的导图 · ' + map)
    return {
      before: JSON.parse(readGitMap(file, from).replace(/^\uFEFF/, '')),
      current: JSON.parse(readGitMap(file, to).replace(/^\uFEFF/, '')),
      baselineLabel: map + ' @ ' + from,
      currentLabel: map + ' @ ' + to
    }
  }
  const files = args.filter(arg => !arg.startsWith('--'))
  if (files.length < 2) throw Error(usage)
  return {
    before: readFile(files[0]),
    current: readFile(files[1]),
    baselineLabel: files[0],
    currentLabel: files[1]
  }
}

try {
  const sources = sourcePair()
  const report = compareMaps(sources.before, sources.current, sources)
  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log('图 ID：' + report.mapId)
    console.log('基线：' + report.baseline.label + ' · 当前：' + report.current.label)
    console.log('节点：' + report.baseline.nodeCount + ' → ' + report.current.nodeCount)
    if (!report.changes.length) console.log('没有业务差异。')
    for (const change of report.changes) {
      console.log('[' + kindName[change.kind] + '] ' + (change.uid || '关系') + ' · ' + change.message)
      if (change.before !== undefined || change.after !== undefined)
        console.log('  ' + (change.before || '（无）') + ' → ' + (change.after || '（无）'))
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
