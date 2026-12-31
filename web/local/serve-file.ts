import fs from 'node:fs'
import type { ServerResponse } from 'node:http'
import { pipeline } from 'node:stream'

export function serveFile(file: string, res: ServerResponse): void {
  if (res.req.method === 'HEAD') {
    res.end()
    return
  }
  // A disconnected client must also close the source file, even before EOF.
  pipeline(fs.createReadStream(file), res, error => {
    if (error) res.destroy()
  })
}
