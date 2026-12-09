// Native modal dialogs keep keyboard focus inside and make the page inert.
'use client'

import { useLayoutEffect, useRef } from 'react'
import { cn } from '@/lib/utils'

export default function PreviewDialog({ trigger, onClose, label, className, onKeyDown, children }) {
  const dialogRef = useRef(null)

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    const root = document.documentElement
    const previousOverflow = root.style.overflow
    dialog.showModal()
    root.style.overflow = 'hidden'
    dialog.querySelector('[data-preview-close]')?.focus({ preventScroll: true })

    return () => {
      dialog.close()
      root.style.overflow = previousOverflow
      trigger?.focus({ preventScroll: true })
    }
  }, [trigger])

  function closeOnBackdrop(event) {
    if (event.target !== event.currentTarget) return
    const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) onClose()
  }

  return (
    <dialog
      ref={dialogRef}
      aria-label={label}
      className={cn('backdrop:bg-black/80', className)}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={closeOnBackdrop}
      onKeyDown={onKeyDown}
    >
      {children}
    </dialog>
  )
}
