import { FileSession, mapFileName, newMapFile } from './file-session.ts'
import { compileGraph } from './graph-compiler.ts'
import { label, pack, prepare } from './model.mjs'
import type { MapNode } from './layout.ts'

type SaveKind = 'save' | 'as' | 'copy' | 'legacy' | 'compile'
type DirectoryPicker = (options: { mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle>
type Destination = FileSession | { download: string } | null

export function suggestName(name: string, suffix = '') {
  return name.replace(/\.(smm|json)$/i, '').replace(/[\\/:*?"<>|]/g, '-') + suffix + '.smm'
}

export function download(text: string, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 2000)
}

function chooseDestination(suggested: string): Promise<Destination> {
  const picker = (window as Window & { showDirectoryPicker?: DirectoryPicker })
    .showDirectoryPicker?.bind(window)
  if (!picker) return Promise.resolve({ download: suggested })

  const dialog = document.querySelector<HTMLDialogElement>('#saveDialog')!
  const form = document.querySelector<HTMLFormElement>('#saveForm')!
  const input = document.querySelector<HTMLInputElement>('#saveName')!
  const error = document.querySelector<HTMLElement>('#saveError')!
  const cancel = document.querySelector<HTMLButtonElement>('#saveCancel')!
  const alternate = document.querySelector<HTMLButtonElement>('#saveDownload')!
  const create = document.querySelector<HTMLButtonElement>('#saveCreate')!
  input.value = suggested
  error.hidden = true
  input.oninput = () => { error.hidden = true }

  return new Promise(resolve => {
    function busy(value: boolean) {
      for (const control of [input, cancel, alternate, create]) control.disabled = value
    }
    function finish(result: Destination) {
      dialog.close()
      resolve(result)
    }
    const submit = async (asDownload: boolean) => {
      if (create.disabled) return
      error.hidden = true
      try {
        const name = mapFileName(input.value)
        if (asDownload) return finish({ download: name })
        busy(true)
        const directory = await picker({ mode: 'readwrite' })
        finish(await newMapFile(directory, name))
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        if (cause instanceof DOMException && cause.name === 'NotAllowedError')
          error.textContent = '未获得文件夹读写权限，请重新选择或下载副本。'
        else if (cause instanceof DOMException && cause.name === 'TypeMismatchError')
          error.textContent = '已有同名文件夹，请换一个文件名。'
        else
          error.textContent = cause instanceof Error ? cause.message : '无法创建文件，请换个文件夹或下载副本。'
        error.hidden = false
      } finally {
        busy(false)
      }
    }
    form.onsubmit = event => {
      event.preventDefault()
      void submit(false)
    }
    alternate.onclick = () => submit(true)
    cancel.onclick = () => finish(null)
    dialog.oncancel = event => {
      event.preventDefault()
      if (!create.disabled) finish(null)
    }
    dialog.showModal()
    input.focus()
    input.setSelectionRange(0, suggested.length - 4)
  })
}

export async function saveMap(
  doc: { root: MapNode },
  kind: SaveKind,
  session: FileSession | null,
  filename: string,
  wikiIndex?: unknown
) {
  const source = kind === 'copy' ? prepare(doc, true).doc : doc
  const compiled = compileGraph(source, { wikiIndex })
  if (!compiled.ok) return { status: 'invalid', report: compiled.report } as const

  // Finish serialization before any new file can be created.
  const text = JSON.stringify(pack(compiled.doc, kind === 'legacy'), null, 2) + '\n'
  const direct = kind === 'save' || kind === 'compile'
  const suffix = kind === 'copy' ? '-新图' : kind === 'legacy' ? '-旧版' : '-副本'
  const target = direct && session
    ? session
    : await chooseDestination(suggestName(filename || label(doc.root), suffix))
  if (!target) return { status: 'cancelled' } as const
  if ('download' in target) {
    download(text, target.download)
    return { status: 'download' } as const
  }
  await target.save(text)
  return {
    status: 'saved',
    target,
    switchFile: kind !== 'copy' && kind !== 'legacy',
    compiled: compiled.doc
  } as const
}
