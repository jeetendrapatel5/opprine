'use client'

import { useState } from 'react'
import {
  Archive, Clapperboard, Download, ExternalLink, File, FileText, FileSpreadsheet,
  Image, Music2, PenTool, Presentation, X,
} from 'lucide-react'
import { formatSize } from '@/components/dashboard/requests/request-format'
import { downloadUrl, isCloudinaryUpload } from '@/lib/file-kind'
import { cn } from '@/lib/utils'
import { focusRing } from '../ui'
import PreviewDialog from './PreviewDialog'

const KIND_TILE = {
  image: Image, video: Clapperboard, audio: Music2, pdf: FileText,
  document: FileText, spreadsheet: FileSpreadsheet, presentation: Presentation,
  archive: Archive, design: PenTool, file: File,
}

// Match the update strip's quiet actions, with a full 44px hit area.
export const fileActionClass = cn(
  'inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold',
  'text-fp-portal-accent-strong hover:bg-fp-portal-raised motion-safe:transition-colors',
  focusRing,
)

// Only the start may ellipsize. Keep the end, including the extension, visible.
export function FileName({ name, className, compact = false }) {
  const extension = name.match(/\.[a-z0-9]{1,12}$/i)?.[0] ?? ''
  const base = Array.from(extension ? name.slice(0, -extension.length) : name)
  const keep = Math.min(6, Math.floor(base.length / 3))
  const split = base.length - keep
  const tail = base.slice(split).join('')

  return (
    <span title={name} className={cn('block min-w-0', className)}>
      <span className="sr-only">{name}</span>
      <span aria-hidden="true" className="flex min-w-0">
        <span dir="auto" className="min-w-0 truncate">{base.slice(0, split).join('')}</span>
        {tail && (
          <span dir="rtl" className={cn('max-w-[25%] shrink-0 overflow-hidden whitespace-nowrap', compact && '@max-[260px]:hidden')}>
            <bdi>{tail}</bdi>
          </span>
        )}
        {extension && <span dir="ltr" className="shrink-0">{extension}</span>}
      </span>
    </span>
  )
}

export function FileActions({ file, toolbar = false, compact = false, children }) {
  const actionClass = cn(fileActionClass, compact && 'rounded-md px-1.5')
  return (
    <div className={cn('flex max-w-full items-center', toolbar || compact ? 'shrink-0 flex-nowrap' : 'flex-wrap')}>
      {children}
      <a
        href={file.url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={'Open ' + file.name + ' in a new tab'}
        className={actionClass}
      >
        {!compact && <ExternalLink className="size-4 shrink-0" aria-hidden="true" />}
        <span className={toolbar ? 'hidden sm:inline' : ''}>{toolbar ? 'Open original' : 'Open'}</span>
      </a>
      <a
        href={downloadUrl(file.url)}
        target="_blank"
        rel="noopener noreferrer"
        download={file.name}
        aria-label={'Download ' + file.name}
        className={actionClass}
      >
        {!compact && <Download className="size-4 shrink-0" aria-hidden="true" />}
        <span className={toolbar ? 'hidden sm:inline' : ''}>Download</span>
      </a>
    </div>
  )
}

function fileMeta(file) {
  const size = Number.isFinite(file.size) && file.size > 0 ? formatSize(file.size) : ''
  return [file.label, size].filter(Boolean).join(' · ')
}

export function FileKind({ file }) {
  const Icon = KIND_TILE[file.kind]
  return (
    <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-md bg-fp-portal-raised text-fp-portal-text-secondary">
      <Icon className="size-4" />
    </span>
  )
}

export function FileCaption({ file }) {
  return (
    <figcaption className="@container flex min-w-0 items-center justify-between gap-x-1 pt-1">
      <div className="flex min-w-0 items-center gap-1 text-xs text-fp-portal-text-muted">
        <FileName name={file.name} compact className="overflow-hidden" />
        <span className="shrink-0 whitespace-nowrap tabular-nums">· {fileMeta(file)}</span>
      </div>
      <FileActions file={file} compact />
    </figcaption>
  )
}

function PdfDialog({ file, trigger, onClose }) {
  return (
    <PreviewDialog
      trigger={trigger}
      onClose={onClose}
      label={'Preview ' + file.name}
      className="fixed inset-0 m-auto h-[85dvh] w-[90vw] max-h-none max-w-none flex-col overflow-hidden rounded-xl border border-fp-portal-border bg-fp-portal-surface open:flex"
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-fp-portal-border px-3">
        <FileName name={file.name} className="flex-1 text-sm font-semibold text-fp-portal-text-primary" />
        <button data-preview-close type="button" aria-label="Close preview" onClick={onClose} className={fileActionClass}>
          <X className="size-5" aria-hidden="true" />
        </button>
      </header>
      {/* The browser PDF viewer needs an unsandboxed frame. Only our file CDN
          gets that mode. Other URLs stay sandboxed and have the fallback link. */}
      <iframe
        src={file.url}
        title={file.name}
        sandbox={isCloudinaryUpload(file.url) ? undefined : ''}
        referrerPolicy="no-referrer"
        className="min-h-0 w-full flex-1 bg-fp-portal-raised"
      />
      <div className="flex shrink-0 flex-wrap items-center gap-x-1 border-t border-fp-portal-border px-3">
        <span className="text-sm text-fp-portal-text-secondary">Can&apos;t see it?</span>
        <a href={file.url} target="_blank" rel="noopener noreferrer" className={fileActionClass}>
          Open in a new tab <ExternalLink className="size-4" aria-hidden="true" />
        </a>
      </div>
    </PreviewDialog>
  )
}

export default function FileCard({ file, message }) {
  const [trigger, setTrigger] = useState(null)

  return (
    <div className="min-w-0">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2">
        <div className="flex min-w-0 flex-1 basis-28 items-center gap-2">
          <FileKind file={file} />
          <div className="min-w-0">
            <FileName name={file.name} className="text-sm font-medium text-fp-portal-text-primary" />
            <p className="text-xs tabular-nums text-fp-portal-text-muted">
              {[fileMeta(file), message].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>
        <FileActions file={file} compact>
          {file.kind === 'pdf' && (
            <button
              type="button"
              onClick={(event) => setTrigger(event.currentTarget)}
              aria-label={'Preview ' + file.name}
              className={cn(fileActionClass, 'rounded-md px-1.5')}
            >
              Preview
            </button>
          )}
        </FileActions>
      </div>
      {trigger && <PdfDialog file={file} trigger={trigger} onClose={() => setTrigger(null)} />}
    </div>
  )
}
