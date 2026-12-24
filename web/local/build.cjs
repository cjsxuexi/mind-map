const path = require('node:path')
const fs = require('node:fs')
// esbuild removes type annotations. Refuse to replace the running bundle on errors.
require('node:child_process').execFileSync(
  process.execPath,
  [require.resolve('typescript/bin/tsc'), '--noEmit', '-p', __dirname],
  { stdio: 'inherit', windowsHide: true }
)
const paths = [
  path.resolve(__dirname, '../../simple-mind-map/node_modules'),
  path.resolve(__dirname, '../node_modules'),
  ...(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean),
  path.resolve(__dirname, '../../../mind-map/simple-mind-map/node_modules'),
  path.resolve(__dirname, '../../../mind-map/web/node_modules'),
  path.resolve(__dirname, '../../../../mind-map/simple-mind-map/node_modules'),
  path.resolve(__dirname, '../../../../mind-map/web/node_modules')
]
fs.mkdirSync(path.join(__dirname, '.run', 'maps'), { recursive: true })
const sampleDir = path.join(__dirname, 'samples')
if (fs.existsSync(sampleDir)) {
  for (const file of fs.readdirSync(sampleDir)) {
    if (!file.endsWith('.smm')) continue
    const target = path.join(__dirname, '.run', 'maps', file)
    if (!fs.existsSync(target)) fs.copyFileSync(path.join(sampleDir, file), target)
  }
}
const original = fs.readFileSync(
  path.resolve(__dirname, '../../index.html'),
  'utf8'
)
fs.writeFileSync(
  path.join(__dirname, '.run/editor.html'),
  original.replace(
    /<script [^>]*id="LA_COLLECT"[\s\S]*?<\/script><script>try \{[\s\S]*?<\/script>/,
    ''
  )
)
require(require.resolve('esbuild', {
  paths: [
    path.resolve(__dirname, '..'),
    path.resolve(__dirname, '../../../mind-map/web'),
    path.resolve(__dirname, '../../../../mind-map/web')
  ]
})).buildSync({
  absWorkingDir: __dirname,
  entryPoints: ['app.js'],
  bundle: true,
  minify: true,
  legalComments: 'inline',
  nodePaths: paths,
  platform: 'browser',
  target: 'es2022',
  outfile: '.run/app.js'
})
