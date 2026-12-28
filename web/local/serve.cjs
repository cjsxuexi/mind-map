const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { mapFiles } = require('./local-files.ts')
const { serveWiki } = require('./wiki-server.ts')
const { readGitMap, gitRefs } = require('./git-source.ts')
const log = message =>
  fs.appendFileSync(
    path.join(__dirname, '.run/web.log'),
    new Date().toISOString() + ' node ' + process.pid + ' ' + message + '\n'
  )
process.on('uncaughtExceptionMonitor', error =>
  log(error.stack || String(error))
)
process.on('exit', code => log('exit ' + code))
const host = '127.0.0.1'
const port = Number(process.env.MAP_PORT || 18088)
const assets = path.resolve(__dirname, '../../dist')
const routes = {
  '/': 'index.html',
  '/app.js': '.run/app.js',
  '/style.css': 'style.css',
  '/schema.json': 'smm.schema.json',
  '/editor/': 'index.html',
  '/editor-classic/': '.run/editor.html',
  '/license': '../../LICENSE'
}
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.smm': 'application/json',
  '.json': 'application/json'
}
const server = http.createServer((req, res) => {
  const end = (code, body) => {
    res.statusCode = code
    res.end(body)
  }
  try {
    if (![host + ':' + port, 'localhost:' + port].includes(req.headers.host))
      return end(403)
    const raw = decodeURIComponent(new URL(req.url, 'http://' + host).pathname)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'" +
        (raw === '/editor-classic/' ? " 'unsafe-inline'" : '') +
        "; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'none'"
    )
    if (raw === '/wiki') return serveWiki(__dirname, req, res)
    if (!['GET', 'HEAD'].includes(req.method)) return end(403)
    if (raw === '/health') {
      res.setHeader('Content-Type', 'application/json')
      return end(
        200,
        JSON.stringify({
          pid: process.pid,
          uptime: Math.floor(process.uptime())
        })
      )
    }
    if (raw === '/maps') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      return end(200, JSON.stringify([...mapFiles(__dirname).keys()].sort()))
    }
    if (raw === '/git-map') {
      const query = new URL(req.url, 'http://' + host).searchParams
      const map = query.get('map')
      const ref = query.get('ref')
      if (!map || !ref || query.getAll('map').length !== 1 || query.getAll('ref').length !== 1)
        return end(400, '需要导图别名和 Git 版本')
      const file = mapFiles(__dirname).get(map)
      if (!file) return end(404, '未找到登记的导图')
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      return end(200, readGitMap(file, ref))
    }
    if (raw === '/git-refs') {
      const query = new URL(req.url, 'http://' + host).searchParams
      const map = query.get('map')
      if (!map || query.getAll('map').length !== 1)
        return end(400, '需要导图别名')
      const file = mapFiles(__dirname).get(map)
      if (!file) return end(404, '未找到登记的导图')
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      return end(200, JSON.stringify(gitRefs(file)))
    }
    let file = Object.hasOwn(routes, raw)
      ? path.resolve(__dirname, routes[raw])
      : null
    if (raw.startsWith('/maps/'))
      file = mapFiles(__dirname).get(raw.slice(6))
    if (/^\/editor(?:-classic)?\/dist\/[\w./-]+$/.test(raw)) {
      const target = path.resolve(assets, raw.replace(/^\/editor(?:-classic)?\/dist\//, ''))
      if (target.startsWith(assets + path.sep)) file = target
    }
    if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile())
      return end(404, 'Not found')
    res.setHeader(
      'Content-Type',
      (types[path.extname(file)] || 'text/plain') + '; charset=utf-8'
    )
    const stream = fs.createReadStream(file)
    stream.on('error', () => res.destroy())
    stream.pipe(res)
  } catch {
    end(400)
  }
})
server.listen(port, host, () => {
  fs.writeFileSync(path.join(__dirname, '.run', 'pid.txt'), String(process.pid))
  log('listening ' + host + ':' + port)
})
