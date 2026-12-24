import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

test('diff CLI emits the same report contract as the file review entry', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mind-map-diff-cli-'))
  try {
    const before = {
      root: {
        data: { uid: 'root', text: '旧标题', mmMeta: { mapId: 'demo' } },
        children: []
      }
    }
    const current = structuredClone(before)
    current.root.data.text = '新标题'
    const oldFile = path.join(dir, 'before.smm')
    const newFile = path.join(dir, 'current.smm')
    fs.writeFileSync(oldFile, JSON.stringify(before))
    fs.writeFileSync(newFile, JSON.stringify(current))
    const result = spawnSync(process.execPath, ['diff.cjs', oldFile, newFile, '--json'], {
      cwd: path.dirname(fileURLToPath(import.meta.url)),
      encoding: 'utf8'
    })
    assert.equal(result.status, 0, result.stderr)
    const report = JSON.parse(result.stdout)
    assert.deepEqual(report.changes.map(change => [change.kind, change.uid]), [['title', 'root']])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
