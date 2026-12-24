#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const { validateMap, statusName, severityName } = require('./validator.ts')
const { config } = require('./local-files.ts')

const usage = `用法：node check.cjs <file.smm> [--wiki-index index.json] [--config-dir web/local] [--json]`
const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  console.log(usage)
  console.log('默认从当前本机入口的 .run/local.json 生成 Wiki 标题索引。未配置时显示未核验。')
  process.exit(0)
}
const jsonOutput = args.includes('--json')
const valueOf = flag => {
  const index = args.indexOf(flag)
  if (index < 0 || !args[index + 1] || args[index + 1].startsWith('--')) return undefined
  return args[index + 1]
}
const fileArg = args.find(value => !value.startsWith('--') && value !== valueOf('--wiki-index') && value !== valueOf('--config-dir'))
if (!fileArg) {
  console.error(usage)
  process.exitCode = 2
} else {
  const file = path.resolve(fileArg)
  let input
  let parseError
  try {
    input = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    parseError = error
  }

  const readIndex = () => {
    const indexFile = valueOf('--wiki-index')
    if (indexFile) {
      return JSON.parse(fs.readFileSync(path.resolve(indexFile), 'utf8').replace(/^\uFEFF/, ''))
    }
    const dir = path.resolve(valueOf('--config-dir') || __dirname)
    let local
    try {
      local = config(dir)
    } catch (error) {
      return { chapters: [], problems: [error.message] }
    }
    if (!Array.isArray(local.wiki) || !local.wiki.length) return null
    try {
      const { wikiRequest } = require('./wiki-server.ts')
      return wikiRequest(local.wiki, { action: 'index' })
    } catch (error) {
      return { chapters: [], problems: [error.message] }
    }
  }

  let report
  if (parseError) {
    report = validateMap(null)
    const detail = parseError instanceof Error ? parseError.message : String(parseError)
    const issue = {
      ...report.issues[0],
      rule: 'MAP000',
      message: 'JSON 解析失败 · ' + detail,
      fix: '修复 JSON 语法后重新校验'
    }
    report = { ...report, ok: false, status: 'invalid', errors: [issue], warnings: [], issues: [issue] }
  } else {
    let index
    try {
      index = readIndex()
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      index = { chapters: [], problems: ['索引文件读取失败 · ' + detail] }
    }
    report = validateMap(input, { wikiIndex: index })
  }

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log('状态：' + statusName[report.status] + (report.mapId ? ' · 图 ID ' + report.mapId : ''))
    console.log('Wiki：' + (report.wiki.indexed ? '已加载标题索引' : '未提供标题索引') + ' · 已验证 ' + report.wiki.verified + ' · 未授权 ' + report.wiki.unauthorized)
    if (!report.issues.length) console.log('校验通过，没有问题。')
    for (const issue of report.issues) {
      const target = issue.uid ? ' · UID ' + issue.uid : ''
      console.log('[' + severityName[issue.severity] + '] ' + issue.rule + ' · ' + issue.path + target)
      console.log('  ' + issue.message)
      console.log('  修复：' + issue.fix)
    }
  }
  process.exitCode = report.ok ? 0 : 1
}
