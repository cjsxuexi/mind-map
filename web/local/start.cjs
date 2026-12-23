const { execFileSync } = require('node:child_process')
const path = require('node:path')
execFileSync(
  'powershell.exe',
  [
    '-NoProfile',
    '-NonInteractive',
    '-File',
    path.join(__dirname, 'manage.ps1'),
    'Start',
    '-Port',
    process.env.MAP_PORT || '18088'
  ],
  { windowsHide: true, stdio: 'inherit' }
)
