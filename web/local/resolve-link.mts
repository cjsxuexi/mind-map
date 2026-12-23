import { readFileSync } from 'node:fs'
import { resolveWikiURI, serviceBase } from './map-uri.ts'

// The installer and the protocol handler share the same validator.
const [arg, value] = process.argv.slice(2)
if (arg === '--base' && process.argv.length === 4) {
  console.log(serviceBase(value).href)
} else if (process.argv.length === 3) {
  const json = readFileSync(new URL('./settings.json', import.meta.url), 'utf8')
  console.log(
    resolveWikiURI(arg, JSON.parse(json.replace(/^\uFEFF/, '')).baseUrl)
  )
} else {
  throw Error('无效的启动参数')
}
