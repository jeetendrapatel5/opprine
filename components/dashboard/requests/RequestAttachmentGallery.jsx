'use client'

import { useRef, useState } from 'react'
import Image from 'next/image'
import { ChevronLeft, ChevronRight, Download, FolderArchive } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { FileTypeIcon } from '@/components/portal/ui'
import { cloudinaryUploadUrl, requestZipName, safeDownloadName } from '@/lib/client-request-download'
import { fileTypeLabel } from '@/lib/portal-format'
import { cn } from '@/lib/utils'
import { formatSize } from './request-format'
import { ActionButton, labelClass } from './request-ui'

const legacyTypes = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  zip: 'application/zip',
}

function getAttachment(file, position) {
  const name = file.fileName || 'Uploaded file'
  const extension = name.split('.').pop().toLowerCase()
  const type = file.fileType || (Object.hasOwn(legacyTypes, extension) ? legacyTypes[extension] : '')
  const url = cloudinaryUploadUrl(file.fileUrl)
  return { position, name, type, url, image: Boolean(url && type.startsWith('image/')), size: file.fileSize }
}

function AttachmentImage({ file, preview = false }) {
  const [failed, setFailed] = useState(false)
  if (!file.image || failed) {
    return (
      <span className="flex h-full flex-col items-center justify-center gap-2 px-3 text-center text-xs text-fp-text-secondary [overflow-wrap:anywhere]">
        <span aria-hidden="true"><FileTypeIcon fileType={file.type} className="size-7 text-fp-text-tertiary" /></span>
        {preview ? 'Preview unavailable' : fileTypeLabel(file.type) || 'File'}
      </span>
    )
  }
  return (
    <Image
      src={file.url}
      alt={preview ? file.name : ''}
      unoptimized
      fill
      loading={preview ? 'eager' : 'lazy'}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="object-contain"
    />
  )
}

function AttachmentCard({ file, onPreview, onDownload, pending }) {
  const details = (
    <>
      <span className="relative block h-28 overflow-hidden bg-fp-base/50 sm:h-32">
        <AttachmentImage file={file} />
      </span>
      <span className="block min-w-0 px-3 pt-3">
        <span title={file.name} className="block truncate text-xs font-semibold text-fp-text-primary">{file.name}</span>
        <span className="mt-1 block text-xs text-fp-text-secondary">
          {file.size === 0 ? '0 B' : formatSize(file.size) || 'Size unavailable'}
        </span>
      </span>
    </>
  )

  return (
    <li className="min-w-0 overflow-hidden rounded-lg border border-fp-border bg-fp-surface">
      {file.image ? (
        <button
          type="button"
          aria-label={`Preview ${file.name}`}
          onClick={(event) => onPreview(file, event.currentTarget)}
          className="block w-full min-w-0 cursor-pointer text-left hover:bg-fp-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fp-accent/40"
        >
          {details}
        </button>
      ) : details}
      <div className="px-3 py-3">
        <ActionButton
          icon={Download}
          aria-label={`Download ${file.name}`}
          loading={pending === file.position}
          disabled={!file.url || pending !== null}
          onClick={() => onDownload(file)}
          className="cursor-pointer"
        >
          Download
        </ActionButton>
      </div>
    </li>
  )
}

function AttachmentPreview({ images, index, onNavigate, onClose, returnFocus, onDownload, pending, error }) {
  const file = images[index]
  const next = () => onNavigate(Math.min(index + 1, images.length - 1))
  const previous = () => onNavigate(Math.max(index - 1, 0))
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent
        className="flex max-h-[calc(100dvh-2rem)] min-w-0 flex-col gap-0 overflow-hidden sm:max-w-4xl"
        onCloseAutoFocus={(event) => {
          if (!returnFocus.current?.isConnected) return
          event.preventDefault()
          returnFocus.current.focus()
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault()
            if (event.key === 'ArrowLeft') previous()
            else next()
          }
        }}
      >
        <div className="space-y-1 px-4 py-3 pr-12">
          <DialogTitle className="leading-normal [overflow-wrap:anywhere]">{file.name}</DialogTitle>
          <DialogDescription aria-live="polite">Image {index + 1} of {images.length}</DialogDescription>
        </div>
        <div className="relative h-[60dvh] min-h-0 shrink border-y border-fp-border bg-fp-base">
          <AttachmentImage key={file.position} file={file} preview />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 sm:px-4">
          {images.length > 1 && (
            <div className="flex gap-2">
              <ActionButton icon={ChevronLeft} aria-label="Previous image" title="Previous image" onClick={previous} disabled={index === 0} className="cursor-pointer px-2.5" />
              <ActionButton icon={ChevronRight} aria-label="Next image" title="Next image" onClick={next} disabled={index === images.length - 1} className="cursor-pointer px-2.5" />
            </div>
          )}
          <ActionButton
            icon={Download}
            loading={pending === file.position}
            disabled={pending !== null}
            onClick={() => onDownload(file)}
            className="ml-auto cursor-pointer"
          >
            Download
          </ActionButton>
          {error && <p role="alert" className="w-full text-xs text-fp-danger">{error}</p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export default function RequestAttachmentGallery({ request, projectId }) {
  const [previewIndex, setPreviewIndex] = useState(null)
  const [pending, setPending] = useState(null)
  const [error, setError] = useState('')
  const busy = useRef(false)
  const previewTrigger = useRef(null)
  const files = [request, ...(request.additionalFiles ?? [])]
    .map((file, position) => (file.fileName || file.fileUrl ? getAttachment(file, position) : null))
    .filter(Boolean)
  const images = files.filter((file) => file.image)
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/requests/${encodeURIComponent(request.id)}/files`

  async function download(file) {
    if (busy.current) return
    busy.current = true
    setPending(file?.position ?? 'all')
    setError('')
    try {
      const response = await fetch(file ? `${endpoint}?position=${file.position}` : endpoint)
      if (!response.ok) throw new Error('Download failed.')
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = file ? safeDownloadName(file.name) : requestZipName(request.title)
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      setError(file ? 'Could not download this file. Please try again.' : 'Could not download all files. Please try again.')
    } finally {
      busy.current = false
      setPending(null)
    }
  }

  return (
    <>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className={cn(labelClass, 'mb-0')}>Client&rsquo;s answer</p>
        {files.length > 0 && (
          <ActionButton
            icon={FolderArchive}
            onClick={() => download()}
            loading={pending === 'all'}
            disabled={pending !== null || files.some((file) => !file.url)}
            className="cursor-pointer"
          >
            Download all
          </ActionButton>
        )}
      </div>
      {files.length ? (
        <ul aria-label="Uploaded files" className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-3">
          {files.map((file) => (
            <AttachmentCard
              key={file.position}
              file={file}
              pending={pending}
              onDownload={download}
              onPreview={(image, trigger) => {
                previewTrigger.current = trigger
                setError('')
                setPreviewIndex(images.indexOf(image))
              }}
            />
          ))}
        </ul>
      ) : <p className="text-xs text-fp-text-secondary">No file.</p>}
      {error && previewIndex === null && <p role="alert" className="mt-2 text-xs text-fp-danger">{error}</p>}
      {images[previewIndex] && (
        <AttachmentPreview
          images={images}
          index={previewIndex}
          onNavigate={setPreviewIndex}
          onClose={() => setPreviewIndex(null)}
          returnFocus={previewTrigger}
          onDownload={download}
          pending={pending}
          error={error}
        />
      )}
    </>
  )
}
