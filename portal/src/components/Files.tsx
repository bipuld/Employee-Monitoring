import { Download, FileText, Image as ImageIcon, Paperclip, Upload, X } from 'lucide-react'
import { useRef, useState, type DragEvent, type ReactNode } from 'react'

import { me } from '../lib/api'
import { addFile, fileLink, sizeText, useFileLink, useTaskAction } from '../lib/queries'
import type { TaskDetail, TaskFile } from '../lib/types'
import { Button, IconButton } from './ui'

/** Button that opens the file dialog. Several files can be chosen at once. */
export function PickFiles({ busy, children, add }: { busy?: boolean; children: ReactNode; add: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input ref={input} type="file" multiple hidden aria-hidden onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = '' }} />
      <Button small icon={Paperclip} className="self-start" busy={busy} onClick={() => input.current?.click()}>{children}</Button>
    </>
  )
}

/** Files chosen for a task that is not saved yet. */
export const Chosen = ({ files, drop }: { files: File[]; drop: (n: number) => void }) =>
  files.map((f, i) => (
    <div key={i} className="step-line">
      <span>{f.name} <small>{sizeText(f.size)}</small></span>
      <IconButton icon={X} size={15} label={`Remove file: ${f.name}`} onClick={() => drop(i)} />
    </div>
  ))

export function Files({ task }: { task: TaskDetail }) {
  const user = me()!
  const [sending, setSending] = useState('')
  const [over, setOver] = useState(false)
  const gave = user.manages || task.created_by === user.id
  const settled = task.status === 'done' || task.status === 'cancelled'
  async function send(files: File[]) {
    for (const [i, file] of files.entries()) {
      setSending(files.length > 1 ? `Sending ${i + 1} of ${files.length}` : 'Sending')
      if (!(await addFile(task.id, file))) break
    }
    setSending('')
  }
  function dropped(e: DragEvent) {
    e.preventDefault()
    setOver(false)
    if (!task.removed && !sending && e.dataTransfer.files.length) void send([...e.dataTransfer.files])
  }
  return (
    <section className={over ? 'files files-over' : 'files'} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={dropped}>
      <h4>Files {task.files.length > 0 && <small>{task.files.length}</small>}</h4>
      {task.files.map((f) => <One key={f.id} task={task.id} file={f} mayDrop={gave || (f.by === user.id && !settled)} />)}
      {!task.removed && <PickFiles busy={!!sending} add={(files) => void send(files)}>{sending || 'Add files'}</PickFiles>}
      {over && <p className="files-hint"><Upload size={17} /> Drop them here</p>}
    </section>
  )
}

function One({ task, file, mayDrop }: { task: number; file: TaskFile; mayDrop: boolean }) {
  const [sure, setSure] = useState(false)
  const act = useTaskAction()
  const picture = useFileLink(task, file).data
  const open = () => void fileLink(task, file.id, file.name)
  const from = `${sizeText(file.size)}${file.by_name ? `, ${file.by_name}` : ''}`
  return (
    <div className="file">
      {file.photo ? (
        <a className="file-look" href={picture} target="_blank" rel="noreferrer" aria-label={`Open ${file.name}`}>{picture ? <img src={picture} alt="" loading="lazy" /> : <ImageIcon size={20} />}</a>
      ) : <span className="file-look"><FileText size={20} /></span>}
      {file.photo ? <a className="file-name" href={picture} target="_blank" rel="noreferrer"><b>{file.name}</b><small>{from}</small></a>
        : <button type="button" className="file-name" onClick={open}><b>{file.name}</b><small>{from}</small></button>}
      {sure ? (
        <>
          <Button small onClick={() => setSure(false)}>Keep</Button>
          <Button small kind="bad" busy={act.isPending} onClick={() => act.mutate({ id: task, path: `files/${file.id}`, method: 'DELETE' })}>Remove</Button>
        </>
      ) : (
        <>
          {!file.photo && <IconButton icon={Download} size={17} label={`Download ${file.name}`} onClick={open} />}
          {mayDrop && <IconButton icon={X} size={16} label={`Remove file: ${file.name}`} onClick={() => setSure(true)} />}
        </>
      )}
    </div>
  )
}
