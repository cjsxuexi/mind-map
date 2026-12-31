import test from 'node:test'
import assert from 'node:assert/strict'
import { FileSession, mapFileName, newMapFile } from './file-session.ts'

const original = '{"root":{"data":{"text":"原图"}}}'
const next = '{"root":{"data":{"text":"修改"}}}'

function file(initial = original) {
  const disk = { value: initial, writes: 0, aborts: 0, fail: '', concurrent: false }
  const handle = {
    name: '01-system.smm',
    getFile: async () => new File([disk.value], '01-system.smm'),
    async createWritable(options: { mode: string }) {
      assert.equal(options.mode, 'exclusive')
      disk.writes++
      let staged = ''
      return {
        async write(text: string) {
          staged = text
          if (disk.fail === 'write') throw Error('write')
          if (disk.concurrent) disk.value = 'external'
        },
        async close() {
          if (disk.fail === 'close') throw Error('close')
          disk.value = disk.fail === 'readback' ? '' : staged
        },
        async abort() { disk.aborts++ }
      }
    }
  } as unknown as FileSystemFileHandle
  return { disk, handle }
}

test('rejects existing originals, unrelated maps and empty files without creating anything', async () => {
  for (const initial of [original, next, '']) {
    const { disk, handle } = file(initial)
    let creates = 0
    const dir = {
      async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
        assert.equal(name, handle.name)
        if (options?.create) creates++
        return handle
      }
    } as FileSystemDirectoryHandle
    await assert.rejects(newMapFile(dir, handle.name), /已有/)
    assert.equal(creates, 0)
    assert.equal(disk.writes, 0)
    assert.equal(disk.value, initial)
  }
})

test('only a missing leaf permits creation and a race cannot replace a populated file', async () => {
  let reason = 'NotAllowedError'
  let creates = 0
  const { disk, handle } = file()
  const dir = {
    async getFileHandle(_name: string, options?: FileSystemGetFileOptions) {
      if (!options?.create) throw new DOMException('lookup', reason)
      creates++
      return handle
    }
  } as FileSystemDirectoryHandle
  await assert.rejects(newMapFile(dir, 'a'), /lookup/)
  assert.equal(creates, 0)
  reason = 'NotFoundError'
  const session = await newMapFile(dir, 'a')
  await assert.rejects(session.save(next), /外部修改/)
  assert.equal(creates, 1)
  assert.equal(disk.writes, 0)
  assert.equal(disk.value, original)
})

test('only single valid SMM filenames are accepted', () => {
  for (const name of ['', '.smm', '.', '..', '../a', 'a\\b', 'D:a', 'nul', 'a.smm:x', 'bad\0'])
    assert.throws(() => mapFileName(name), /文件名/)
  assert.equal(mapFileName('中文 1.SMM'), '中文 1.smm')
  assert.equal(mapFileName('map.v2'), 'map.v2.smm')
})

test('failed staging and failed commit abort, preserve the baseline and allow retry', async () => {
  for (const stage of ['write', 'close']) {
    const { disk, handle } = file()
    const session = new FileSession(handle, original)
    await assert.rejects(session.save('  '), /空文件/)
    assert.equal(disk.writes, 0)
    disk.fail = stage
    await assert.rejects(session.save(next), { message: stage })
    assert.equal(disk.aborts, 1)
    assert.equal(disk.value, original)
    disk.fail = ''
    await session.save(next)
    assert.equal(disk.value, next)
  }
})

test('external edits during staging survive and incorrect readback never reports success', async () => {
  const { disk, handle } = file()
  const session = new FileSession(handle, original)
  disk.concurrent = true
  await assert.rejects(session.save(next), /外部修改/)
  assert.equal(disk.value, 'external')
  assert.equal(disk.aborts, 1)
  disk.concurrent = false
  disk.value = original
  disk.fail = 'readback'
  await assert.rejects(session.save(next), /写入后/)
  await assert.rejects(session.save(next), /外部修改/)
})
