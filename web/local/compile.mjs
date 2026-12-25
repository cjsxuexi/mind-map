import fs from 'node:fs'
import path from 'node:path'
import { compileGraph } from './graph-compiler.ts'

const args = process.argv.slice(2)
const valueOf = flag => {
  const index = args.indexOf(flag)
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--')
    ? args[index + 1]
    : undefined
}
const source = args.find(value => !value.startsWith('--') && value !== valueOf('--output'))
if (!source || args.includes('--help') || args.includes('-h')) {
  console.log('用法：node compile.mjs <smm 文件> [--output 文件] [--wiki-index index.json] [--check] [--json]')
  process.exit(source ? 0 : 2)
}
const file = path.resolve(source)
let input
try {
  input = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
} catch (error) {
  console.error('读取 SMM 失败：' + (error instanceof Error ? error.message : String(error)))
  process.exit(1)
}
let wikiIndex
try {
  const indexFile = valueOf('--wiki-index')
  wikiIndex = indexFile
    ? JSON.parse(fs.readFileSync(path.resolve(indexFile), 'utf8').replace(/^\uFEFF/, ''))
    : undefined
} catch (error) {
  console.error('读取 Wiki 索引失败：' + (error instanceof Error ? error.message : String(error)))
  process.exit(1)
}
const result = compileGraph(input, { wikiIndex })
if (args.includes('--json')) console.log(JSON.stringify(result, null, 2))
if (!result.ok) {
  if (!args.includes('--json')) console.error(JSON.stringify(result.report, null, 2))
  process.exit(1)
}
if (args.includes('--check')) process.exit(0)
const output = path.resolve(valueOf('--output') || file)
const temp = path.join(path.dirname(output), '.' + path.basename(output) + '.' + process.pid + '.tmp')
try {
  fs.writeFileSync(temp, JSON.stringify(result.doc, null, 2) + '\n', 'utf8')
  fs.renameSync(temp, output)
  if (!args.includes('--json')) process.stdout.write('compiled ' + output + '\n')
} catch (error) {
  try { fs.rmSync(temp, { force: true }) } catch {}
  console.error('写入编译结果失败：' + (error instanceof Error ? error.message : String(error)))
  process.exit(1)
}
