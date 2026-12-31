// Keep this separate from the DOM so normal saves and new files share every check.
export class FileSession {
  readonly handle: FileSystemFileHandle
  private base: string
  private queue = Promise.resolve()

  constructor(handle: FileSystemFileHandle, base: string) {
    this.handle = handle
    this.base = base
  }

  private async checkBase() {
    const file = await this.handle.getFile()
    if ((!this.base && file.size !== 0) || (await file.text()) !== this.base)
      throw Error('检测到外部修改，已停止写入。请另存副本。')
  }

  save(text: string): Promise<void> {
    const write = async () => {
      if (!text.trim()) throw Error('不能写入空文件')
      await this.checkBase()
      // Older browsers ignore mode. Recheck after staging, before committing.
      const options = { keepExistingData: false, mode: 'exclusive' } as const
      const stream = await this.handle.createWritable(options)
      try {
        await stream.write(text)
        await this.checkBase()
        await stream.close()
      } catch (error) {
        try {
          await stream.abort()
        } catch {
          // A failed close can already have released the stream.
        }
        throw error
      }
      if ((await (await this.handle.getFile()).text()) !== text)
        throw Error('写入后内容不一致，请保留当前页面并另存副本。')
      this.base = text
    }
    this.queue = this.queue.then(write, write)
    return this.queue
  }
}

export function mapFileName(input: string): string {
  const stem = input.trim().replace(/\.smm$/i, '')
  if (!stem || /[. ]$|[\\/:*?"<>|\x00-\x1f]/.test(stem) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(stem))
    throw Error('请输入有效的文件名，不要包含路径或特殊字符。')
  return stem + '.smm'
}

// A save picker can truncate an existing file *before* returning a handle.
// Only look up the requested leaf in a user-selected directory. Never enumerate it.
export async function newMapFile(dir: FileSystemDirectoryHandle, input: string) {
  const name = mapFileName(input)
  try {
    await dir.getFileHandle(name)
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error
    // create:true is not exclusive. FileSession also checks the empty baseline
    // before writing and before committing in case a file appeared meanwhile.
    return new FileSession(await dir.getFileHandle(name, { create: true }), '')
  }
  throw Error('文件夹里已有「' + name + '」，请换一个文件名。')
}
