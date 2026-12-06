// The delivery message and image notes share one review form.
'use client'

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { File, ImageIcon, Loader2, Plus, Send, Trash2, X } from 'lucide-react'
import axios from 'axios'

const MAX_CHECKLIST_ITEMS = 3
const MAX_PINS = 8

const focusClass = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fp-accent'
const inputClass = `
  w-full min-w-0 rounded-lg border border-fp-border bg-fp-base px-3 py-2
  text-base text-fp-text-primary placeholder:text-fp-text-secondary/75 sm:text-sm
  focus:border-fp-accent/50 focus:outline-none focus:ring-2 focus:ring-fp-accent/30
`
const labelClass = 'mb-1 block text-sm font-medium text-fp-text-primary'
const textButton = `cursor-pointer rounded text-xs font-semibold text-fp-accent hover:text-fp-accent-hover ${focusClass}`
const iconButton = `grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-fp-text-secondary hover:bg-fp-surface ${focusClass}`
const secondaryButton = `cursor-pointer rounded-lg border border-fp-border px-3 py-2 text-fp-text-primary hover:bg-fp-surface ${focusClass}`
const primaryButton = `cursor-pointer rounded-lg bg-fp-accent px-3 py-2 font-semibold text-fp-base hover:bg-fp-accent-hover disabled:cursor-not-allowed disabled:opacity-50 ${focusClass}`

function isImage(file) {
  return file?.fileType?.startsWith('image/')
}

function isEnter(event) {
  return event.key === 'Enter' && !event.nativeEvent.isComposing
}

// Keep the delivery message in its own pane and share the form's state.
function MessagePane({
  id, className, headline, setHeadline, summary, setSummary, checklist,
  addChecklistItem, updateChecklistItem, removeChecklistItem,
}) {
  return (
    <section
      id={`${id}-message`}
      aria-labelledby={`${id}-message-heading`}
      className={`fp-scroll min-h-0 min-w-0 space-y-4 overflow-y-auto p-4 lg:border-r lg:border-fp-border lg:p-5 ${className}`}
    >
      <h3 id={`${id}-message-heading`} className="text-sm font-semibold text-fp-text-primary">Message</h3>

      {/* Headline keeps its normal form behaviour on Enter. */}
      <div>
        <label htmlFor={`${id}-headline`} className={labelClass}>
          Headline <span className="text-fp-danger">*</span>
        </label>
        <input
          id={`${id}-headline`}
          type="text"
          value={headline}
          onChange={(event) => setHeadline(event.target.value)}
          placeholder="e.g. Your homepage design is ready for review"
          aria-describedby={`${id}-headline-hint`}
          className={inputClass}
          required
        />
        <p id={`${id}-headline-hint`} className="mt-1 text-xs text-fp-text-secondary">
          Write this for the client, not yourself. No jargon.
        </p>
      </div>

      {/* Summary gives the client context for the review. */}
      <div>
        <label htmlFor={`${id}-summary`} className={labelClass}>
          Summary <span className="font-normal text-fp-text-secondary">(optional)</span>
        </label>
        <textarea
          id={`${id}-summary`}
          value={summary}
          onChange={(event) => setSummary(event.target.value)}
          placeholder="Describe what was done in plain language. What changed, why, and what they should look at."
          rows={3}
          className={`fp-scroll resize-none ${inputClass}`}
        />
      </div>

      {/* Checklist items stay in the draft when Enter is pressed. */}
      <fieldset className="min-w-0">
        <legend className={labelClass}>
          What should the client check? <span className="font-normal text-fp-text-secondary">(optional)</span>
        </legend>
        <p className="mb-3 text-xs text-fp-text-secondary">
          Give the client up to {MAX_CHECKLIST_ITEMS} specific things to verify.
          {checklist.length > 0 && (
            <span className="ml-2 whitespace-nowrap tabular-nums">{checklist.length} / {MAX_CHECKLIST_ITEMS}</span>
          )}
        </p>
        <div className="space-y-2">
          {checklist.map((item, index) => (
            <div key={index} className="flex items-center gap-2">
              <span aria-hidden="true" className="size-4 shrink-0 rounded border-2 border-fp-border" />
              <input
                type="text"
                aria-label={`Checklist item ${index + 1}`}
                value={item}
                onChange={(event) => updateChecklistItem(index, event.target.value)}
                onKeyDown={(event) => { if (isEnter(event)) event.preventDefault() }}
                placeholder={[
                  'Check that the contact form works',
                  'Review the mobile layout on your phone',
                  'Confirm the brand colours match',
                ][index] ?? 'Add a check item'}
                maxLength={120}
                className={inputClass}
              />
              <button
                type="button"
                aria-label={`Remove checklist item ${index + 1}`}
                onClick={() => removeChecklistItem(index)}
                className={`${iconButton} hover:text-fp-danger`}
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ))}
        </div>
        {checklist.length < MAX_CHECKLIST_ITEMS && (
          <button type="button" onClick={addChecklistItem} className={`mt-2 inline-flex items-center gap-1.5 py-1 ${textButton}`}>
            <Plus className="size-3.5" />
            Add check item
          </button>
        )}
      </fieldset>
    </section>
  )
}

// File buttons scroll sideways without widening the Decision Map.
function FileStrip({ fileOptions, selectedFileId, handleFileSelect }) {
  if (!fileOptions.length) return null

  const chipClass = `flex min-h-14 max-w-52 shrink-0 cursor-pointer items-center gap-2 rounded-lg
    border border-fp-border bg-fp-surface px-2 text-sm text-fp-text-secondary
    hover:text-fp-text-primary aria-pressed:border-fp-accent aria-pressed:bg-fp-accent-muted
    aria-pressed:text-fp-text-primary focus-visible:outline-2 focus-visible:-outline-offset-2
    focus-visible:outline-fp-accent`

  return (
    <div className="fp-scroll flex gap-2 overflow-x-auto pb-2" role="group" aria-label="Highlight a file">
      <button
        type="button"
        aria-pressed={selectedFileId === null}
        onClick={() => handleFileSelect(null)}
        className={chipClass}
      >
        No highlight
      </button>
      {fileOptions.map((file) => (
        <button
          key={file.id}
          type="button"
          title={file.fileName}
          aria-pressed={selectedFileId === file.id}
          onClick={() => handleFileSelect(file.id)}
          className={chipClass}
        >
          {isImage(file) ? (
            // Keep the original attachment URL for files from project updates.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={file.fileUrl} alt="" loading="lazy" className="size-12 shrink-0 rounded object-cover" />
          ) : (
            <File aria-hidden="true" className="size-5 shrink-0" />
          )}
          <span className="truncate">{file.fileName}</span>
        </button>
      ))}
    </div>
  )
}

// The canvas can scroll independently, even when the original image is tall.
function PinCanvas({
  id, file, pins, editingPinId, imageStatus, setImageStatus, canvasRef,
  imageContainerRef, handleImageClick, togglePin,
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-col">
      <p className="shrink-0 border-b border-fp-border bg-fp-surface px-3 py-2 text-xs text-fp-text-secondary">
        {pins.length < MAX_PINS
          ? `Click the image to add a pin (${pins.length}/${MAX_PINS})`
          : `Pin limit reached (${pins.length}/${MAX_PINS}). Delete a pin to add another.`}
      </p>
      <div
        ref={canvasRef}
        className="fp-scroll min-h-0 max-h-[50dvh] overflow-auto overscroll-contain bg-fp-base p-3 lg:max-h-none lg:flex-1"
      >
        {imageStatus !== 'loaded' && (
          <p role="status" className="grid min-h-40 place-items-center rounded-lg bg-fp-surface p-3 text-center text-sm text-fp-text-secondary">
            {imageStatus === 'error' ? 'This image could not be loaded.' : 'Loading image...'}
          </p>
        )}

        {/* No padding or border here. The wrapper must match the image bounds so pin percentages line up. */}
        <div ref={imageContainerRef} className="relative mx-auto w-fit max-w-full" hidden={imageStatus !== 'loaded'}>
          {/* The original image dimensions set the coordinate space. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={file.fileUrl}
            alt={file.fileName}
            className="block h-auto max-w-full cursor-crosshair select-none rounded-lg"
            draggable={false}
            onLoad={() => setImageStatus('loaded')}
            onError={() => setImageStatus('error')}
            onClick={handleImageClick}
          />

          {/* Each numbered marker is centred on its saved image coordinates. */}
          {imageStatus === 'loaded' && pins.map((pin, index) => (
            <button
              key={pin.id}
              id={`${id}-marker-${pin.id}`}
              type="button"
              aria-label={`Pin ${index + 1}: ${pin.title || 'Untitled'}`}
              aria-pressed={editingPinId === pin.id}
              onClick={(event) => {
                event.stopPropagation()
                togglePin(pin.id)
              }}
              style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}
              className={`absolute z-10 grid size-7 -translate-x-1/2 -translate-y-1/2 cursor-pointer
                place-items-center rounded-full bg-indigo-600 text-xs font-bold text-white
                ring-2 ring-indigo-400 hover:scale-110 aria-pressed:bg-indigo-700
                aria-pressed:ring-indigo-300 ${focusClass}`}
            >
              {index + 1}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

// The active row owns the inline editor so only one note is open at a time.
function PinNotesPanel({
  id, pins, editingPinId, editingRowRef, labelRef, explanationRef, editButtonRef,
  updatePin, removePin, editPin, closeEditor,
}) {
  return (
    <section
      aria-labelledby={`${id}-notes-heading`}
      className="fp-scroll min-h-0 min-w-0 border-t border-fp-border bg-fp-surface lg:overflow-y-auto lg:border-t-0 lg:border-l"
    >
      <div className="flex items-center justify-between gap-2 px-3 py-3">
        <h4 id={`${id}-notes-heading`} className="text-sm font-semibold text-fp-text-primary">Decision notes</h4>
        <span className="text-xs tabular-nums text-fp-text-secondary">{pins.length} / {MAX_PINS}</span>
      </div>
      {pins.length === 0 && (
        <p className="px-3 pb-4 text-sm text-fp-text-secondary">No pins yet. Click anywhere on the image.</p>
      )}
      {pins.length > 0 && (
        <ol className="space-y-2 px-3 pb-3">
          {pins.map((pin, index) => {
            const isEditing = editingPinId === pin.id
            const pinId = `${id}-note-${pin.id}`
            return (
              <li key={pin.id} ref={isEditing ? editingRowRef : null} className="scroll-my-2">
                <div className="flex min-w-0 items-center gap-2 rounded-lg border border-fp-border bg-fp-raised px-2 py-1">
                  <span className="grid size-5 shrink-0 place-items-center rounded-full bg-indigo-600 text-xs font-semibold text-white">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm text-fp-text-secondary" title={pin.title}>
                    {pin.title || 'Untitled'}
                  </span>
                  <button
                    ref={isEditing ? editButtonRef : null}
                    type="button"
                    aria-expanded={isEditing}
                    aria-controls={isEditing ? pinId : undefined}
                    onClick={() => editPin(pin.id)}
                    className={`shrink-0 px-1 py-2 ${textButton}`}
                  >
                    {isEditing ? 'Close' : 'Edit'}
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove pin ${index + 1}`}
                    onClick={() => removePin(pin.id)}
                    className={`${iconButton} hover:text-fp-danger`}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>

                {/* Enter on Label moves to Explanation. Escape closes just this editor. */}
                {isEditing && (
                  <div
                    id={pinId}
                    onKeyDown={(event) => {
                      if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
                      event.preventDefault()
                      event.stopPropagation()
                      closeEditor()
                    }}
                    className="mt-1 space-y-2 rounded-lg border border-fp-accent/20 bg-fp-accent-muted p-3"
                  >
                    <div>
                      <div className="flex items-baseline justify-between gap-2">
                        <label htmlFor={`${pinId}-label`} className={labelClass}>Label</label>
                        <span className="text-xs tabular-nums text-fp-text-secondary">{(pin.title ?? '').length}/40</span>
                      </div>
                      <input
                        ref={labelRef}
                        id={`${pinId}-label`}
                        type="text"
                        value={pin.title ?? ''}
                        onChange={(event) => updatePin(pin.id, 'title', event.target.value)}
                        onKeyDown={(event) => {
                          if (!isEnter(event)) return
                          event.preventDefault()
                          explanationRef.current?.focus()
                        }}
                        maxLength={40}
                        placeholder="e.g. Navigation"
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <div className="flex items-baseline justify-between gap-2">
                        <label htmlFor={`${pinId}-explanation`} className={labelClass}>Explanation</label>
                        <span className="text-xs tabular-nums text-fp-text-secondary">{(pin.note ?? '').length}/220</span>
                      </div>
                      <textarea
                        ref={explanationRef}
                        id={`${pinId}-explanation`}
                        value={pin.note ?? ''}
                        onChange={(event) => updatePin(pin.id, 'note', event.target.value)}
                        maxLength={220}
                        rows={3}
                        placeholder="Why did you make this decision?"
                        className={`fp-scroll block resize-none ${inputClass}`}
                      />
                    </div>
                    <button type="button" onClick={closeEditor} className={`text-xs ${primaryButton}`}>
                      Done
                    </button>
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}

export default function DeliveryModal({ milestone, fileOptions = [], onSuccess, onClose }) {
  const id = useId()

  // Load saved pins only with the image they belong to.
  const savedFile = milestone.deliveryFileUrl
    ? fileOptions.find((file) => file.fileUrl === milestone.deliveryFileUrl)
    : null
  const [selectedFileId, setSelectedFileId] = useState(savedFile?.id ?? null)
  const [pendingFileId, setPendingFileId] = useState(undefined)
  const [pins, setPins] = useState(() =>
    isImage(savedFile) && Array.isArray(milestone.deliveryAnnotations) ? milestone.deliveryAnnotations : []
  )
  const [editingPinId, setEditingPinId] = useState(null)
  const [imageStatus, setImageStatus] = useState('loading')
  const [mobileTab, setMobileTab] = useState('details')

  const [headline, setHeadline] = useState(milestone.deliveryHeadline ?? '')
  const [summary, setSummary] = useState(milestone.deliverySummary ?? '')
  const [checklist, setChecklist] = useState(() =>
    (milestone.deliveryChecklist ?? []).filter((item) => item.trim() !== '')
  )
  const [isSubmitting, setIsSubmitting] = useState(false)

  const closeButtonRef = useRef(null)
  const canvasRef = useRef(null)
  const imageContainerRef = useRef(null)
  const editingRowRef = useRef(null)
  const labelRef = useRef(null)
  const explanationRef = useRef(null)
  const editButtonRef = useRef(null)
  const focusNewLabel = useRef(false)

  const selectedFile = fileOptions.find((file) => file.id === selectedFileId) ?? null
  const pinsWithNoNote = pins.filter((pin) => !pin.note?.trim()).length

  // Lock page scrolling and return focus to the opener when the modal closes.
  useEffect(() => {
    const { style } = document.body
    const previousOverflow = style.overflow
    const opener = document.activeElement
    style.overflow = 'hidden'
    closeButtonRef.current?.focus({ preventScroll: true })

    return () => {
      style.overflow = previousOverflow
      opener?.focus({ preventScroll: true })
    }
  }, [])

  // Reveal the active editor after it renders. Focusing a new label must not move the canvas.
  useLayoutEffect(() => {
    if (!editingPinId) return
    editingRowRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    if (focusNewLabel.current) {
      labelRef.current?.focus({ preventScroll: true })
      focusNewLabel.current = false
    }
  }, [editingPinId, mobileTab])

  // Keep keyboard focus inside the dialog. The editor handles its own Escape first.
  const handleDialogKeyDown = (event) => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      onClose()
    }
    if (event.key !== 'Tab') return

    const controls = [...event.currentTarget.querySelectorAll('button:not(:disabled), input, textarea')]
      .filter((control) => control.getClientRects().length > 0)
    const first = controls[0]
    const last = controls.at(-1)

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first?.focus()
    }
  }

  // Keep the current image and pins until the user confirms the switch.
  const selectFile = (fileId) => {
    setSelectedFileId(fileId)
    setPendingFileId(undefined)
    setImageStatus('loading')
    setEditingPinId(null)
    setPins([])
  }

  const handleFileSelect = (fileId) => {
    if (fileId === selectedFileId) {
      setPendingFileId(undefined)
    } else if (pins.length > 0) {
      setPendingFileId(fileId)
    } else {
      selectFile(fileId)
    }
  }

  // Checklist changes stay local until the delivery is submitted.
  const addChecklistItem = () => {
    if (checklist.length < MAX_CHECKLIST_ITEMS) setChecklist((prev) => [...prev, ''])
  }
  const updateChecklistItem = (index, value) => {
    setChecklist((prev) => prev.map((item, i) => i === index ? value : item))
  }
  const removeChecklistItem = (index) => {
    setChecklist((prev) => prev.filter((_, i) => i !== index))
  }

  // Use the displayed image bounds after scrolling and resizing. Keep the existing edge clamp.
  const handleImageClick = (event) => {
    if (imageStatus !== 'loaded' || pins.length >= MAX_PINS || !imageContainerRef.current) return

    const rect = imageContainerRef.current.getBoundingClientRect()
    const x = Math.max(0.02, Math.min(0.98, (event.clientX - rect.left) / rect.width))
    const y = Math.max(0.02, Math.min(0.98, (event.clientY - rect.top) / rect.height))
    const pin = { id: `ann_${Date.now()}`, x, y, title: '', note: '' }

    setPins((prev) => [...prev, pin])
    focusNewLabel.current = true
    setEditingPinId(pin.id)
  }

  const togglePin = (pinId) => {
    setEditingPinId(editingPinId === pinId ? null : pinId)
  }
  const closeEditor = () => {
    editButtonRef.current?.focus({ preventScroll: true })
    setEditingPinId(null)
  }

  // Centre the marker inside the canvas without moving the mobile tab.
  const editPin = (pinId) => {
    togglePin(pinId)
    if (editingPinId === pinId) return

    const canvas = canvasRef.current
    const marker = document.getElementById(`${id}-marker-${pinId}`)
    if (!canvas || !marker) return

    const canvasTop = canvas.getBoundingClientRect().top
    const { top, height } = marker.getBoundingClientRect()
    canvas.scrollTo({
      top: canvas.scrollTop + top - canvasTop - (canvas.clientHeight - height) / 2,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
  }

  const updatePin = (pinId, field, value) => {
    setPins((prev) => prev.map((pin) => pin.id === pinId ? { ...pin, [field]: value } : pin))
  }
  const removePin = (pinId) => {
    setPins((prev) => prev.filter((pin) => pin.id !== pinId))
    if (editingPinId === pinId) setEditingPinId(null)
  }

  // Send the same delivery fields. Only a selected image can carry annotations.
  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSubmitting || !headline.trim()) return

    setIsSubmitting(true)
    try {
      const cleanedChecklist = checklist.map((item) => item.trim()).filter((item) => item !== '')
      const isImageSelected = selectedFile?.fileType?.startsWith('image/')
      const annotationsToSend = isImageSelected ? pins : null

      const response = await axios.patch(`/api/milestones/${milestone.id}`, {
        status: 'IN_REVIEW',
        deliveryHeadline: headline.trim(),
        deliverySummary: summary.trim(),
        deliveryChecklist: cleanedChecklist,
        deliveryFileUrl: selectedFile?.fileUrl ?? null,
        deliveryFileName: selectedFile?.fileName ?? null,
        deliveryFileType: selectedFile?.fileType ?? null,
        deliveryAnnotations: annotationsToSend,
      })

      onSuccess(response.data)
      onClose()
    } catch {
      alert('Failed to send for review. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-fp-base/60 backdrop-blur-sm"
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onSubmit={handleSubmit}
        onKeyDown={handleDialogKeyDown}
        className="flex h-[92dvh] w-[min(96vw,1200px)] flex-col overflow-hidden rounded-xl border border-fp-border bg-fp-raised shadow-2xl lg:h-[min(90dvh,820px)]"
      >
        {/* The header and footer sit outside the scrolling panes. */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-fp-border px-4 py-3 lg:px-5">
          <div className="min-w-0">
            <h2 id={`${id}-title`} className="text-sm font-semibold text-fp-text-primary">Send for Client Review</h2>
            <p className="mt-0.5 line-clamp-2 wrap-anywhere text-xs text-fp-text-secondary">
              &quot;{milestone.title}&quot;
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close review form"
            className={`${iconButton} hover:text-fp-text-primary`}
          >
            <X className="size-4" />
          </button>
        </header>

        {/* Mobile shows one pane at a time. Desktop keeps both mounted and visible. */}
        <div className="shrink-0 border-b border-fp-border px-3 py-2 lg:hidden">
          <div role="group" aria-label="Review form view" className="grid grid-cols-2 gap-1 rounded-lg bg-fp-base p-1">
            <button
              type="button"
              aria-pressed={mobileTab === 'details'}
              aria-controls={`${id}-message`}
              onClick={() => setMobileTab('details')}
              className={`cursor-pointer rounded-md px-2 py-2 text-sm font-medium text-fp-text-secondary
                hover:text-fp-text-primary aria-pressed:bg-fp-raised aria-pressed:text-fp-text-primary ${focusClass}`}
            >
              Details
            </button>
            <button
              type="button"
              aria-pressed={mobileTab === 'map'}
              aria-controls={`${id}-map`}
              onClick={() => setMobileTab('map')}
              className={`flex cursor-pointer items-center justify-center gap-2 rounded-md px-2 py-2 text-sm
                font-medium text-fp-text-secondary hover:text-fp-text-primary aria-pressed:bg-fp-raised
                aria-pressed:text-fp-text-primary ${focusClass}`}
            >
              Decision Map
              <span className="rounded-full bg-fp-accent-muted px-2 text-xs tabular-nums text-fp-accent">
                {pins.length}
              </span>
            </button>
          </div>
        </div>

        {/* min-h-0 lets these panes shrink to the available space and scroll within it. */}
        <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] lg:grid-cols-[340px_1fr]">
          <MessagePane
            id={id}
            className={mobileTab === 'details' ? '' : 'hidden lg:block'}
            headline={headline}
            setHeadline={setHeadline}
            summary={summary}
            setSummary={setSummary}
            checklist={checklist}
            addChecklistItem={addChecklistItem}
            updateChecklistItem={updateChecklistItem}
            removeChecklistItem={removeChecklistItem}
          />

          <section
            id={`${id}-map`}
            aria-labelledby={`${id}-map-heading`}
            className={`fp-scroll min-h-0 min-w-0 flex-col overflow-y-auto lg:flex lg:overflow-visible
              ${mobileTab === 'map' ? 'flex' : 'hidden'}`}
          >
            <div className="shrink-0 border-b border-fp-border px-3 pt-3 lg:px-4">
              <h3 id={`${id}-map-heading`} className="mb-2 hidden text-sm font-semibold text-fp-text-primary lg:block">
                Decision Map
              </h3>
              <FileStrip fileOptions={fileOptions} selectedFileId={selectedFileId} handleFileSelect={handleFileSelect} />

              {/* Switching to another file or to No highlight requires the same confirmation. */}
              {pendingFileId !== undefined && (
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-fp-warning/30 bg-fp-surface px-3 py-2 text-xs">
                  <p role="status" className="text-fp-warning">
                    Switching images removes your {pins.length} {pins.length === 1 ? 'pin' : 'pins'}.
                  </p>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => selectFile(pendingFileId)} className={primaryButton}>Switch</button>
                    <button type="button" onClick={() => setPendingFileId(undefined)} className={secondaryButton}>Keep</button>
                  </div>
                </div>
              )}
            </div>

            {isImage(selectedFile) ? (
              <div className="grid min-w-0 shrink-0 lg:min-h-0 lg:flex-1 lg:shrink lg:grid-cols-[1fr_280px] lg:grid-rows-[minmax(0,1fr)]">
                <PinCanvas
                  key={selectedFile.id}
                  id={id}
                  file={selectedFile}
                  pins={pins}
                  editingPinId={editingPinId}
                  imageStatus={imageStatus}
                  setImageStatus={setImageStatus}
                  canvasRef={canvasRef}
                  imageContainerRef={imageContainerRef}
                  handleImageClick={handleImageClick}
                  togglePin={togglePin}
                />
                <PinNotesPanel
                  id={id}
                  pins={pins}
                  editingPinId={editingPinId}
                  editingRowRef={editingRowRef}
                  labelRef={labelRef}
                  explanationRef={explanationRef}
                  editButtonRef={editButtonRef}
                  updatePin={updatePin}
                  removePin={removePin}
                  editPin={editPin}
                  closeEditor={closeEditor}
                />
              </div>
            ) : (
              <div className="grid flex-1 place-content-center justify-items-center gap-2 bg-fp-surface px-6 py-8 text-center">
                <ImageIcon aria-hidden="true" className="size-6 text-fp-accent" />
                <p className="max-w-xs text-pretty text-sm text-fp-text-secondary">
                  {fileOptions.length === 0
                    ? 'No files attached yet. Post an update with a file first.'
                    : selectedFile
                      ? 'Pins are only available for images.'
                      : 'Pick an image above, then click on it to explain your design decisions.'}
                </p>
              </div>
            )}
          </section>
        </div>

        {/* The warning is informational and never blocks submission. */}
        <footer className="grid shrink-0 gap-2 border-t border-fp-border px-3 py-2 sm:flex sm:items-center sm:justify-between sm:px-5 sm:py-3">
          <div aria-live="polite" className="flex flex-wrap items-baseline gap-x-3 text-xs">
            <span className="tabular-nums text-fp-text-secondary">{pins.length} / {MAX_PINS} pins</span>
            {pinsWithNoNote > 0 && (
              <span className="text-fp-warning">
                {pinsWithNoNote} {pinsWithNoNote === 1 ? 'note has' : 'notes have'} no explanation
              </span>
            )}
          </div>
          <div className="flex gap-2 text-sm">
            <button type="button" onClick={onClose} className={`flex-1 font-medium sm:flex-none ${secondaryButton}`}>
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !headline.trim()}
              className={`flex flex-1 items-center justify-center gap-2 whitespace-nowrap sm:flex-none ${primaryButton}`}
            >
              {isSubmitting ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
              {isSubmitting ? 'Sending...' : 'Send for Review'}
            </button>
          </div>
        </footer>
      </form>
    </div>
  )
}
