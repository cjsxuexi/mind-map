import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { McpError, McpService } from './mcp.ts'

const here = path.dirname(fileURLToPath(import.meta.url))

function runGit(dir, args) {
  const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.trim()
}

function sample(mapId = 'demo') {
  return {
    root: {
      data: {
        uid: 'root',
        text: '示例导图',
        mmMeta: {
          formatVersion: 1,
          mapId,
          edges: [
            { from: 'root', to: 'timeout-b', label: '处理', kind: '-->' },
            { from: 'timeout-b', to: 'root', label: '重试', kind: '-.->' }
          ]
        },
        imgMap: { hero: 'data:image/png;base64,YQ==' }
      },
      children: [
        { data: { uid: 'timeout-a', text: '超时', note: 'A 等待' }, children: [] },
        {
          data: {
            uid: 'timeout-b',
            text: '超时',
            note: '等待',
            image: 'hero',
            imageSize: { width: 10, height: 10 },
            generalization: [{ uid: 'timeout-summary', text: '摘要' }]
          },
          children: []
        }
      ]
    },
    layout: 'mindMap'
  }
}

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mind-map-mcp-'))
  fs.writeFileSync(path.join(dir, 'demo.smm'), JSON.stringify(sample(), null, 2) + '\n')
  runGit(dir, ['init', '-q'])
  runGit(dir, ['config', 'user.email', 'mcp-test@example.invalid'])
  runGit(dir, ['config', 'user.name', 'MCP Test'])
  runGit(dir, ['add', 'demo.smm'])
  runGit(dir, ['commit', '-m', 'base', '-q'])
  return {
    dir,
    config: { root: dir, aliases: { demo: 'demo.smm', scratch: 'scratch.smm' }, writable: true }
  }
}

function code(error) {
  assert.ok(error instanceof McpError)
  return error.code
}

test('Agent MCP reads, searches, checks and returns safe node details', () => {
  const item = fixture()
  try {
    const service = new McpService(item.config)
    const listed = service.call('list_maps')
    assert.equal(listed.items.length, 2)
    assert.equal(listed.items.find(row => row.alias === 'demo').exists, true)
    assert.equal(listed.items.find(row => row.alias === 'scratch').exists, false)

    const map = service.call('get_map', { alias: 'demo' })
    assert.equal(map.mapId, 'demo')
    assert.equal(map.nodeCount, 4)
    assert.equal(map.nodes.some(node => node.uid === 'timeout-b'), true)
    assert.equal(typeof map.sha256, 'string')

    const found = service.call('search_nodes', { alias: 'demo', text: '超时' })
    assert.deepEqual(found.items.map(node => node.uid), ['timeout-a', 'timeout-b'])
    const node = service.call('get_node', { alias: 'demo', uid: 'timeout-b' })
    assert.equal(node.note, '等待')
    assert.equal(node.image.key, 'hero')
    assert.equal('data' in node, false)
    const summary = service.call('get_node', { alias: 'demo', uid: 'timeout-summary' })
    assert.equal(summary.parentUid, 'timeout-b')
    assert.equal(summary.title, '摘要')
    assert.equal(service.call('search_nodes', { alias: 'demo', text: '摘要' }).items[0].uid, 'timeout-summary')
    assert.equal(service.call('check_map', { alias: 'demo' }).report.ok, true)
  } finally {
    fs.rmSync(item.dir, { recursive: true, force: true })
  }
})
test('Agent MCP applies a UID patch atomically and exposes Git diff/history', () => {
  const item = fixture()
  try {
    const service = new McpService(item.config)
    const before = service.call('get_map', { alias: 'demo' })
    const patched = service.call('patch_map', {
      alias: 'demo',
      base: { sha256: before.sha256, gitHead: before.gitHead },
      reason: '补充重试条件',
      ops: [{ op: 'set', uid: 'timeout-b', field: 'note', old: '等待', value: '先核对结果' }]
    })
    assert.deepEqual(patched.touched, ['timeout-b'])
    assert.equal(service.call('get_node', { alias: 'demo', uid: 'timeout-b' }).note, '先核对结果')
    const diff = service.call('show_diff', { alias: 'demo', ref: 'HEAD' })
    assert.equal(diff.report.summary.note, 1)
    assert.equal(diff.report.summary.total, 1)
    assert.equal(service.call('map_history', { alias: 'demo' }).commits.length, 1)

    const current = service.call('get_map', { alias: 'demo' })
    assert.throws(() => service.call('patch_map', {
      alias: 'demo',
      base: { sha256: current.sha256, gitHead: current.gitHead },
      ops: [
        { op: 'set', uid: 'timeout-b', field: 'text', old: '超时', value: '重试超时' },
        { op: 'set', uid: 'timeout-b', field: 'secret', old: '', value: '泄露' }
      ]
    }), error => code(error) === 'FIELD_FORBIDDEN')
    assert.equal(service.call('get_node', { alias: 'demo', uid: 'timeout-b' }).title, '超时')
  } finally {
    fs.rmSync(item.dir, { recursive: true, force: true })
  }
})

test('Agent MCP creates and two-phase deletes a registered file', () => {
  const item = fixture()
  try {
    const service = new McpService(item.config)
    const head = service.call('get_map', { alias: 'demo' }).gitHead
    const document = sample('scratch')
    const created = service.call('create_map', { alias: 'scratch', base: { gitHead: head }, document })
    assert.equal(created.mapId, 'scratch')
    assert.equal(service.call('get_map', { alias: 'scratch' }).mapId, 'scratch')
    const preview = service.call('delete_map', { alias: 'scratch', mode: 'dry-run' })
    assert.equal(preview.deleted, undefined)
    assert.throws(() => service.call('delete_map', { alias: 'scratch', mode: 'confirm', token: 'wrong' }), error => code(error) === 'CONFIRMATION_REQUIRED')
    const deleted = service.call('delete_map', { alias: 'scratch', mode: 'confirm', token: preview.token })
    assert.equal(deleted.deleted, true)
    assert.equal(service.call('list_maps').items.find(row => row.alias === 'scratch').exists, false)
  } finally {
    fs.rmSync(item.dir, { recursive: true, force: true })
  }
})

test('Agent MCP rejects stale bases, read-only writes and unsafe configuration', () => {
  const item = fixture()
  try {
    const service = new McpService(item.config)
    const before = service.call('get_map', { alias: 'demo' })
    fs.appendFileSync(path.join(item.dir, 'demo.smm'), ' ')
    assert.throws(() => service.call('patch_map', {
      alias: 'demo',
      base: { sha256: before.sha256, gitHead: before.gitHead },
      ops: [{ op: 'set', uid: 'timeout-b', field: 'note', old: '等待', value: '新值' }]
    }), error => code(error) === 'BASE_STALE')
    assert.throws(() => new McpService({ root: item.dir, aliases: { bad: '../outside.smm' } }), error => code(error) === 'PATH_FORBIDDEN')
    const readonly = new McpService({ ...item.config, writable: false })
    assert.throws(() => readonly.call('patch_map', {
      alias: 'demo',
      base: { sha256: before.sha256, gitHead: before.gitHead },
      ops: [{ op: 'set', uid: 'timeout-b', field: 'note', old: '等待', value: '新值' }]
    }), error => code(error) === 'READ_ONLY')
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'mind-map-mcp-outside-'))
    const junction = path.join(item.dir, 'outside-link')
    try {
      fs.symlinkSync(outside, junction, 'junction')
      assert.throws(() => new McpService({ root: item.dir, aliases: { linked: 'outside-link/demo.smm' } }), error => code(error) === 'PATH_FORBIDDEN')
    } finally {
      fs.rmSync(junction, { recursive: true, force: true })
      fs.rmSync(outside, { recursive: true, force: true })
    }
  } finally {
    fs.rmSync(item.dir, { recursive: true, force: true })
  }
})

test('stdio MCP exposes tools/list and tools/call to an Agent client', () => {
  const item = fixture()
  try {
    const configFile = path.join(item.dir, 'mcp.json')
    fs.writeFileSync(configFile, JSON.stringify(item.config))
    const input = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_map', arguments: { alias: 'demo' } } }
    ].map(JSON.stringify).join('\n') + '\n'
    const result = spawnSync(process.execPath, ['mcp.cjs', configFile], { cwd: here, input, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    const replies = result.stdout.trim().split(/\r?\n/).map(JSON.parse)
    assert.equal(replies[0].result.serverInfo.name, 'mind-map-smm')
    assert.equal(replies[1].result.tools.length, 10)
    assert.equal(JSON.parse(replies[2].result.content[0].text).mapId, 'demo')
  } finally {
    fs.rmSync(item.dir, { recursive: true, force: true })
  }
})
