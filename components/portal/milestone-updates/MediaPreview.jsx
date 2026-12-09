'use client'

import { useCallback, useState } from 'react'
import { Maximize2 } from 'lucide-react'
import { optimizedImageUrl, videoPreviewUrl } from '@/lib/file-kind'
import { cn } from '@/lib/utils'
import { focusRing } from '../ui'
import FileCard, { FileCaption, fileActionClass } from './FileCard'

// A transform can fail even when the original works. Retry the original once.
export function usePreviewImage(url, width) {
  const [attempt, setAttempt] = useState(() => ({
    src: optimizedImageUrl(url, width),
    status: 'loading',
  }))
  const { src, status } = attempt

  const onLoad = useCallback(() => {
    setAttempt((current) => current.src === src && current.status === 'loading'
      ? { src, status: 'loaded' }
      : current)
  }, [src])

  const onError = useCallback(() => {
    setAttempt((current) => {
      if (current.src !== src || current.status === 'failed') return current
      return src === url ? { src, status: 'failed' } : { src: url, status: 'loading' }
    })
  }, [src, url])

  // Cached images can finish before React attaches the event handlers.
  const ref = useCallback((image) => {
    if (!image?.complete) return
    if (image.naturalWidth) onLoad()
    else onError()
  }, [onLoad, onError])

  return { status, imageProps: { ref, src, onLoad, onError } }
}

function ImagePreview({ file, isLatest, onOpen }) {
  const { status, imageProps } = usePreviewImage(file.url, 1000)
  if (status === 'failed') return <FileCard file={file} message="Preview unavailable" />
  const excerpt = Array.from(file.note?.trim() ?? '').slice(0, 100).join('')

  return (
    <figure className="min-w-0">
      <button
        type="button"
        onClick={(event) => onOpen(event.currentTarget)}
        aria-label={'View ' + file.name + ' full size'}
        className={cn(
          'group relative block min-h-11 w-fit max-w-full cursor-zoom-in rounded-md',
          status === 'loading' && 'min-h-40 w-64',
          focusRing,
        )}
      >
        {status === 'loading' && (
          <span aria-hidden="true" className="absolute inset-0 rounded-md bg-fp-portal-raised motion-safe:animate-pulse" />
        )}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          key={imageProps.src}
          {...imageProps}
          alt={excerpt || file.name}
          loading={isLatest ? 'eager' : 'lazy'}
          decoding="async"
          draggable={false}
          className={cn(
            'block h-auto w-auto max-h-72 max-w-full rounded-md border border-fp-portal-border motion-safe:transition-opacity motion-safe:duration-200',
            status === 'loaded' ? 'opacity-100' : 'max-h-40 opacity-0',
          )}
        />
        <span
          aria-hidden="true"
          className="absolute right-2 top-2 flex items-center gap-1 rounded-md bg-fp-portal-surface px-2 py-1 text-xs font-semibold text-fp-portal-accent-strong opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 motion-safe:transition-opacity"
        >
          <Maximize2 className="size-3.5" />
          Expand
        </span>
      </button>
      <FileCaption file={file} />
    </figure>
  )
}

export function VideoPlayer({ file, onError, className }) {
  return (
    <video
      controls
      playsInline
      preload="metadata"
      src={videoPreviewUrl(file.url)}
      aria-label={file.name}
      onError={onError}
      className={cn('block rounded-md bg-fp-portal-ink', className)}
    />
  )
}

function PlayablePreview({ file, onOpen }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <FileCard file={file} message="Preview unavailable" />

  return (
    <figure className="min-w-0">
      {file.kind === 'video' ? (
        <div className="relative">
          <VideoPlayer file={file} onError={() => setFailed(true)} className="max-h-[24rem] w-full" />
          <button
            type="button"
            onClick={(event) => onOpen(event.currentTarget)}
            aria-label={'View ' + file.name + ' full size'}
            className={cn(fileActionClass, 'absolute right-2 top-2 rounded-md bg-fp-portal-surface')}
          >
            <Maximize2 className="size-4" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <audio
          controls
          preload="none"
          src={file.url}
          aria-label={file.name}
          onError={() => setFailed(true)}
          className="block w-full min-w-0"
        />
      )}
      <FileCaption file={file} />
    </figure>
  )
}

export default function MediaPreview({ file, isLatest = false, onOpen }) {
  if (file.kind === 'image') return <ImagePreview key={file.url} file={file} isLatest={isLatest} onOpen={onOpen} />
  if (file.kind === 'video' || file.kind === 'audio') {
    return <PlayablePreview key={file.url} file={file} onOpen={onOpen} />
  }
  return <FileCard file={file} />
}
