const fs = require('node:fs'),
  path = require('node:path'),
  cp = require('node:child_process')
const log = fs.openSync(path.join(__dirname, '.run', 'web.log'), 'a')
const child = cp.spawn(process.execPath, [path.join(__dirname, 'serve.cjs')], {
  cwd: __dirname,
  detached: true,
  windowsHide: true,
  stdio: ['ignore', log, log],
  env: {
    SystemRoot: process.env.SystemRoot,
    MAP_PORT: process.env.MAP_PORT || '18088'
  }
})
console.log('Web PID', child.pid)
child.unref()
