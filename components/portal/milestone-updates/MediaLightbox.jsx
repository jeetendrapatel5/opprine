'use client'

import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { optimizedImageUrl } from '@/lib/file-kind'
import { formatDateTime } from '@/lib/portal-format'
import { cn } from '@/lib/utils'
import { FileActions, FileName, fileActionClass } from './FileCard'
import { usePreviewImage, VideoPlayer } from './MediaPreview'
import PreviewDialog from './PreviewDialog'

function ImageStage({ file }) {
  const { status, imageProps } = usePreviewImage(file.url, 2000)
  if (status === 'failed') return <p className="text-sm text-fp-portal-ink-text">Preview unavailable</p>

  return (
    <>
      {status === 'loading' && <p role="status" className="absolute text-sm text-fp-portal-ink-text">Loading image…</p>}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        key={imageProps.src}
        {...imageProps}
        alt={file.name}
        decoding="async"
        draggable={false}
        className={cn(
          'max-h-full max-w-full object-contain motion-safe:transition-opacity motion-safe:duration-200',
          status === 'loaded' ? 'opacity-100' : 'opacity-0',
        )}
      />
    </>
  )
}

function VideoStage({ file }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <p className="text-sm text-fp-portal-ink-text">Preview unavailable</p>
  return <VideoPlayer file={file} onError={() => setFailed(true)} className="max-h-full max-w-full" />
}

export default function MediaLightbox({ items, activeIndex, trigger, onNavigate, onClose }) {
  const item = items[activeIndex]
  const before = items[activeIndex - 1]
  const after = items[activeIndex + 1]
  const previousImage = before?.kind === 'image' ? before.url : null
  const nextImage = after?.kind === 'image' ? after.url : null
  const swipeStart = useRef(null)

  // Warm only the two adjacent images. Video still loads metadata on demand.
  useEffect(() => {
    for (const url of [previousImage, nextImage]) {
      if (!url) continue
      const image = new window.Image()
      image.src = optimizedImageUrl(url, 2000)
    }
  }, [previousImage, nextImage])

  function step(direction) {
    const index = activeIndex + direction
    if (index >= 0 && index < items.length) onNavigate(index)
  }

  function handleKeyDown(event) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    step(event.key === 'ArrowLeft' ? -1 : 1)
  }

  // A short horizontal swipe lets touch users browse without covering the media.
  function handleTouchEnd(event) {
    const start = swipeStart.current
    swipeStart.current = null
    if (!start) return
    const touch = event.changedTouches[0]
    const dx = touch.clientX - start.clientX
    const dy = touch.clientY - start.clientY
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy)) step(dx > 0 ? -1 : 1)
  }

  if (!item) return null
  const time = item.createdAt ? new Date(item.createdAt) : null
  const timeLabel = time && formatDateTime(time)
  const arrowClass = cn(
    fileActionClass,
    'absolute top-1/2 z-10 hidden -translate-y-1/2 rounded-md bg-fp-portal-surface aria-disabled:cursor-default aria-disabled:opacity-40 md:inline-flex',
  )
  return (
    <PreviewDialog
      trigger={trigger}
      label="Media preview"
      onClose={onClose}
      onKeyDown={handleKeyDown}
      className="fixed inset-0 m-0 h-dvh w-screen max-h-none max-w-none flex-col overflow-hidden bg-transparent open:flex"
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-fp-portal-border bg-fp-portal-surface px-2 sm:px-4">
        <span aria-live="polite" className="shrink-0 text-xs font-semibold tabular-nums text-fp-portal-text-muted">
          {activeIndex + 1} / {items.length}
        </span>
        <FileName name={item.name} className="flex-1 text-sm font-semibold text-fp-portal-text-primary" />
        <FileActions file={item} toolbar />
        <button
          data-preview-close
          type="button"
          aria-label="Close preview"
          onClick={onClose}
          className={cn('shrink-0', fileActionClass)}
        >
          <X className="size-5" aria-hidden="true" />
        </button>
      </header>

      <div
        className="relative flex min-h-0 flex-1 touch-pan-y items-center justify-center px-3 md:px-16"
        onClick={(event) => { if (event.target === event.currentTarget) onClose() }}
        onTouchStart={(event) => { swipeStart.current = event.touches[0] }}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={() => { swipeStart.current = null }}
      >
        <div
          className="pointer-events-none flex h-full min-w-0 max-w-full max-h-[78dvh] items-center justify-center [&_img]:pointer-events-auto [&_video]:pointer-events-auto"
        >
          {item.kind === 'image' ? <ImageStage key={item.id} file={item} /> : <VideoStage key={item.id} file={item} />}
        </div>
        {items.length > 1 && (
          <>
            <button type="button" aria-label="Previous file" aria-disabled={!before} onClick={() => step(-1)} className={cn(arrowClass, 'left-3')}>
              <ChevronLeft className="size-5" aria-hidden="true" />
            </button>
            <button type="button" aria-label="Next file" aria-disabled={!after} onClick={() => step(1)} className={cn(arrowClass, 'right-3')}>
              <ChevronRight className="size-5" aria-hidden="true" />
            </button>
          </>
        )}
      </div>

      {(item.note || timeLabel || items.length > 1) && (
        <footer className="max-h-[25dvh] shrink-0 overflow-y-auto bg-fp-portal-surface px-4 py-2 sm:px-6">
          {item.note && (
            <p className="max-w-prose whitespace-pre-wrap wrap-anywhere text-sm leading-relaxed text-fp-portal-text-primary">
              {item.note}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-x-3 text-xs text-fp-portal-text-muted">
            {timeLabel && <time dateTime={time.toISOString()}>{timeLabel}</time>}
            {items.length > 1 && <span className="md:hidden">Swipe to browse</span>}
          </div>
        </footer>
      )}
    </PreviewDialog>
  )
}
