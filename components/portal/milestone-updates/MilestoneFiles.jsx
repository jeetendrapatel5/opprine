'use client'

import { useId, useState } from 'react'
import { Image as ImageIcon, Play } from 'lucide-react'
import { isCloudinaryUpload, optimizedImageUrl } from '@/lib/file-kind'
import { cn } from '@/lib/utils'
import { focusRing } from '../ui'
import { FileKind, FileName, fileActionClass } from './FileCard'

const INITIAL_COUNT = 6
const isVisual = (file) => file.kind === 'image' || file.kind === 'video'

function thumbnailUrl(file) {
  if (file.kind === 'image') return optimizedImageUrl(file.url, 128)
  if (!isCloudinaryUpload(file.url)) return null

  // Ask Cloudinary for a still frame so the files list never loads the video.
  const url = new URL(file.url)
  if (!/\/video\/upload\/(?!s--)/.test(url.pathname)) return null
  url.pathname = url.pathname.replace('/video/upload/', '/video/upload/c_fill,w_128,h_128,q_auto,f_jpg/')
  return url.href
}

function Thumbnail({ file, onOpen }) {
  const [failed, setFailed] = useState(false)
  const src = thumbnailUrl(file)
  const isVideo = file.kind === 'video'
  return (
    <button
      type="button"
      title={file.name}
      aria-label={'Preview ' + file.name}
      onClick={(event) => onOpen(file.id, event.currentTarget)}
      className={cn('relative grid size-16 cursor-pointer place-items-center overflow-hidden rounded-md bg-fp-portal-raised text-fp-portal-text-secondary', focusRing)}
    >
      {src && !failed && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" onError={() => setFailed(true)} />
      )}
      {(!src || failed) && !isVideo && <ImageIcon className="size-5" aria-hidden="true" />}
      {isVideo && (
        <span className="relative grid size-7 place-items-center rounded-md bg-fp-portal-surface text-fp-portal-text-primary">
          <Play aria-hidden="true" className="size-4" />
        </span>
      )}
    </button>
  )
}

export default function MilestoneFiles({ files, onOpen }) {
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const visible = expanded ? files : files.slice(0, INITIAL_COUNT)
  const visuals = visible.filter(isVisual)
  const documents = visible.filter((file) => !isVisual(file))

  return (
    <section aria-labelledby={id + '-files'} className="min-w-0">
      <h4 id={id + '-files'} className="text-sm font-semibold text-fp-portal-text-primary">
        Files <span className="font-normal tabular-nums text-fp-portal-text-muted">({files.length})</span>
      </h4>
      {files.length ? (
        <div id={id + '-list'} className="mt-2 space-y-2">
          {visuals.length > 0 && (
            <ul className="grid grid-cols-[repeat(auto-fill,4rem)] gap-2">
              {visuals.map((file) => (
                <li key={file.id}><Thumbnail file={file} onOpen={onOpen} /></li>
              ))}
            </ul>
          )}
          {documents.length > 0 && (
            <ul className="divide-y divide-fp-portal-border">
              {documents.map((file) => (
                <li key={file.id} className="flex items-center gap-2">
                  <FileKind file={file} />
                  <div className="min-w-0 flex-1">
                    <FileName name={file.name} className="overflow-hidden text-xs font-medium text-fp-portal-text-primary" />
                    <p className="text-xs text-fp-portal-text-muted">{file.label}</p>
                  </div>
                  <a
                    href={file.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={'Open ' + file.name + ' in a new tab'}
                    className={cn(fileActionClass, 'shrink-0 rounded-md px-1.5')}
                  >
                    Open
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <p className="mt-2 text-sm text-fp-portal-text-secondary">No files yet</p>
      )}
      {files.length > INITIAL_COUNT && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id + '-list'}
          onClick={() => setExpanded(!expanded)}
          className={cn('min-h-11 cursor-pointer rounded-md text-xs font-semibold text-fp-portal-accent-strong hover:underline', focusRing)}
        >
          {expanded ? 'Show fewer files' : 'Show all (' + files.length + ')'}
        </button>
      )}
    </section>
  )
}
