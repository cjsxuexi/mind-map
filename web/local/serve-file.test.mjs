import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs'
import { createServer, get } from 'node:http'
import { serveFile } from './serve-file.ts'

async function listen(t) {
  const server = createServer((req, res) => serveFile(import.meta.filename, res))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  return 'http://127.0.0.1:' + server.address().port
}

test('HEAD opens no file and GET returns the full contents', async t => {
  const url = await listen(t)
  const open = t.mock.method(fs, 'createReadStream')
  const head = await fetch(url, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')
  assert.equal(open.mock.callCount(), 0)
  const response = await fetch(url)
  assert.equal(response.status, 200)
  assert.equal(await response.text(), fs.readFileSync(import.meta.filename, 'utf8'))
})

test('aborting a GET closes the file before EOF', { timeout: 5000 }, async t => {
  const url = await listen(t)
  const read = fs.createReadStream
  // Make the client abort well before the last chunk, even on loopback.
  let source
  t.mock.method(fs, 'createReadStream', file => {
    source = read(file, { highWaterMark: 1 })
    return source
  })
  t.after(() => source?.destroy())
  const [response] = await once(get(url), 'response')
  await once(response, 'data')
  const closed = new Promise(resolve => source.once('close', resolve))
  response.destroy()
  await closed
  assert.equal(source.closed, true)
  assert.equal(source.readableEnded, false)
})
