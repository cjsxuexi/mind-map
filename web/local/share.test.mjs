import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

function run(args, cwd) {
  const result = spawnSync(process.execPath, ['share.cjs', ...args], {
    cwd,
    encoding: 'utf8'
  })
  assert.equal(result.status, 0, result.stderr)
  return result
}

test('share CLI emits a clean package and keeps candidate approval versioned', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mind-map-share-'))
  try {
    const source = path.join(dir, 'source.smm')
    const packageDir = path.join(dir, 'review-1')
    const candidateFile = path.join(dir, 'candidate.json')
    const nextDir = path.join(dir, 'review-2')
    fs.writeFileSync(
      source,
      JSON.stringify({
        root: {
          data: { uid: 'root', text: '入口', mmMeta: { mapId: 'demo', formatVersion: 1 } },
          children: [{ data: { uid: 'node-a', text: '节点 A', note: '旧备注' }, children: [] }]
        }
      }),
      'utf8'
    )
    run(['create', source, packageDir, '--version', 'review-1', '--commit', '0123456789abcdef', '--read-token', 'reader', '--edit-token', 'editor', '--allow-all-wiki'], path.resolve('.'))
    const pkg = JSON.parse(fs.readFileSync(path.join(packageDir, 'reader-package.json'), 'utf8'))
    assert.equal(pkg.manifest.mapVersion, 'review-1')
    assert.doesNotMatch(fs.readFileSync(path.join(packageDir, 'index.html'), 'utf8'), /[A-Za-z]:[\\/]|https?:\/\//i)
    assert.doesNotMatch(fs.readFileSync(path.join(packageDir, 'index.html'), 'utf8'), new RegExp(dir.replaceAll('\\', '\\\\'), 'i'))

    const request = path.join(dir, 'request.json')
    fs.writeFileSync(request, JSON.stringify({
      mapId: pkg.manifest.mapId,
      base: pkg.manifest.contentDigest,
      uid: 'node-a',
      field: 'note',
      old: '旧备注',
      value: '新备注',
      reason: '审核后的说明'
    }), 'utf8')
    run(['candidate', path.join(packageDir, 'reader-package.json'), request, candidateFile, '--editor-token', 'editor', '--author', 'colleague'], path.resolve('.'))
    const candidate = JSON.parse(fs.readFileSync(candidateFile, 'utf8'))
    assert.equal(candidate.status, 'pending')
    run(['approve', path.join(packageDir, 'reader-package.json'), candidateFile, nextDir, '--reviewer', 'reviewer', '--review-token', 'editor', '--version', 'review-2', '--commit', 'fedcba9876543210'], path.resolve('.'))
    const next = JSON.parse(fs.readFileSync(path.join(nextDir, 'reader-package.json'), 'utf8'))
    assert.equal(next.manifest.mapVersion, 'review-2')
    assert.equal(next.manifest.parentVersion, 'review-1')
    assert.equal(next.map.root.children[0].data.note, '新备注')
    assert.equal(pkg.map.root.children[0].data.note, '旧备注')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
