import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { gitRefs, readGitMap } from './git-source.ts'

test('reads the exact SMM content from two Git refs without accepting unsafe refs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mind-map-git-source-'))
  try {
    execFileSync('git', ['init', '-q', dir])
    execFileSync('git', ['-C', dir, 'config', 'user.email', 'test@example.invalid'])
    execFileSync('git', ['-C', dir, 'config', 'user.name', 'mind-map test'])
    const file = path.join(dir, 'sample.smm')
    fs.writeFileSync(file, JSON.stringify({ root: { data: { uid: 'r', text: '旧', mmMeta: { mapId: 'm' } }, children: [] } }))
    execFileSync('git', ['-C', dir, 'add', 'sample.smm'])
    execFileSync('git', ['-C', dir, 'commit', '-qm', 'old'])
    const old = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    fs.writeFileSync(file, JSON.stringify({ root: { data: { uid: 'r', text: '新', mmMeta: { mapId: 'm' } }, children: [] } }))
    execFileSync('git', ['-C', dir, 'commit', '-qam', 'new'])
    const current = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    assert.deepEqual(gitRefs(file), { current, last: old })
    assert.match(readGitMap(file, old), /"text":"旧"/)
    assert.match(readGitMap(file, current), /"text":"新"/)
    assert.throws(() => readGitMap(file, '--all'), /版本标识无效/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
