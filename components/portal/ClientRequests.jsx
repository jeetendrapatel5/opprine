// components/portal/ClientRequests.jsx
// "Needs your input": what the team needs FROM the client, answered inline.
// No login: the magic-link token in the URL is the client's only credential.
//
// Data flow
//   page.jsx (server) -> listPortalRequests(token) -> props: requests, blocked
//   client answers    -> POST /api/portal/:token/requests/:id
//                     -> router.refresh() re-runs page.jsx, so the request moves
//                        from "Needs your input" to "Answered"
//
// The server decides what the client may see and what is valid; the checks
// here only give instant feedback.
//
// Request types
//   TEXT      the client types an answer
//   APPROVAL  approve, or ask for changes (a comment is required)
//   FILE      upload files (POST .../requests/:id/upload, multipart)
'use client'

import { useId, useRef, useState } from 'react'
import axios from 'axios'
import { useRouter } from 'next/navigation'
import { CalendarClock, CheckCircle2, ChevronDown, ClipboardList, Clock, Upload, XCircle } from 'lucide-react'
import { daysSince, formatDueDate, formatSize, isOverdue, plural } from '@/components/dashboard/requests/request-format'
import { getExtension, sendRequestFiles, totalFileBytes, uploadSizeError } from '@/lib/client-request-upload'
import { requestAnchor } from '@/lib/portal-record-links'
import { portalRecordTarget } from './overview-styles'
import { Badge, Button, Card, CardBody, CardHeader, FieldLabel, controlClass, focusRing } from './ui'

// Keep in sync with REQUEST_LIMITS.ANSWER_MAX in lib/client-request-validation.js
const ANSWER_MAX = 5000

// The server writes validation messages for people ("Please write an answer.")
// but prefixes the field name ("answerText: ..."). Drop that prefix here.
function errorMessage(err) {
  const message = err?.response?.data?.error
  if (typeof message === 'string' && message) return message.replace(/^[\w.]+:\s+/, '')
  return 'Something went wrong. Please try again.'
}

// ── One open request, with its answer form ──────────────────────────────────
function RequestCard({ request, token, onHold, uploadLimitBytes, fileAccept }) {
  const router = useRouter()
  const fieldId = useId()

  const [text, setText] = useState('')
  const [declining, setDeclining] = useState(false) // APPROVAL: "Request changes" form open
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  const isApproval = request.type === 'APPROVAL'
  const isFile = request.type === 'FILE'
  const overdue = !onHold && request.dueDate && isOverdue(request.dueDate)

  async function send(payload) {
    setSubmitting(true)
    setError('')
    try {
      await axios.post(`/api/portal/${token}/requests/${request.id}`, payload)
      setDone(true)
      router.refresh()
    } catch (err) {
      setError(errorMessage(err))
      // 409 = already answered (e.g. in another tab), 404 = withdrawn. Either
      // way our copy is out of date: refresh so the page shows the truth.
      const status = err?.response?.status
      if (status === 409 || status === 404) router.refresh()
    } finally {
      setSubmitting(false)
    }
  }

  const canSend = text.trim().length > 0 && !submitting
  const anchor = requestAnchor(request.id)

  return (
    <li id={anchor} tabIndex={-1} aria-labelledby={anchor + '-title'} className={`rounded-md border border-fp-portal-border bg-fp-portal-bg p-4 sm:p-5 ${portalRecordTarget}`}>
      <h3 id={anchor + '-title'} className="break-words text-base font-semibold leading-snug text-fp-portal-text-primary">{request.title}</h3>

      {request.instructions && (
        <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-fp-portal-text-secondary">
          {request.instructions}
        </p>
      )}

      {(request.milestone || request.dueDate) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {request.milestone && <Badge tone="neutral" className="bg-fp-portal-surface ring-1 ring-fp-portal-border">For: {request.milestone.title}</Badge>}
          {request.dueDate && (
            <Badge tone={overdue ? 'danger' : 'neutral'} className={overdue ? '' : 'bg-fp-portal-surface ring-1 ring-fp-portal-border'}>
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              {overdue ? 'Was due' : 'Due'} {formatDueDate(request.dueDate)}
            </Badge>
          )}
        </div>
      )}

      {!onHold && (done ? (
        <p role="status" className="mt-4 flex items-center gap-2 border-t border-fp-portal-border pt-4 text-sm font-semibold text-fp-portal-success">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          Sent. Thank you!
        </p>
      ) : (
        <div className="mt-4 border-t border-fp-portal-border pt-4">
          {isFile && (
            <FileRequestAnswer
              url={`/api/portal/${token}/requests/${request.id}/upload`}
              uploadLimitBytes={uploadLimitBytes}
              fileAccept={fileAccept}
              onDone={() => setDone(true)}
            />
          )}

          {/* TEXT, or the "request changes" comment box of an APPROVAL */}
          {!isFile && (!isApproval || declining) && (
            <>
              <FieldLabel htmlFor={fieldId}>{isApproval ? 'What needs to change?' : 'Your answer'}</FieldLabel>
              <textarea
                id={fieldId}
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={ANSWER_MAX}
                rows={4}
                disabled={submitting}
                placeholder={isApproval ? 'e.g. Please use our navy blue instead.' : 'Type your answer here…'}
                className={controlClass}
              />
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button
                  variant="primary"
                  loading={submitting}
                  disabled={!canSend}
                  onClick={() => send(isApproval ? { approved: false, answerText: text } : { answerText: text })}
                >
                  {isApproval ? 'Send feedback' : 'Send answer'}
                </Button>
                {isApproval && (
                  <Button
                    variant="ghost"
                    disabled={submitting}
                    onClick={() => {
                      setDeclining(false)
                      setText('')
                      setError('')
                    }}
                  >
                    Cancel
                  </Button>
                )}
              </div>
            </>
          )}

          {/* APPROVAL: the two choices */}
          {isApproval && !declining && (
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button className='rounded-lg' icon={XCircle} disabled={submitting} onClick={() => setDeclining(true)}>
                Request changes
              </Button>
              <Button className='rounded-lg' variant="success" icon={CheckCircle2} loading={submitting} onClick={() => send({ approved: true })}>
                Approve
              </Button>
            </div>
          )}
        </div>
      ))}

      {!onHold && error && (
        <p role="alert" className="mt-3 text-sm text-fp-portal-danger">
          {error}
        </p>
      )}
    </li>
  )
}

function FileRequestAnswer({ url, uploadLimitBytes, fileAccept, onDone }) {
  const router = useRouter()
  const fieldId = useId()
  const nextFileId = useRef(0)
  const dragDepth = useRef(0)
  const [selection, setSelection] = useState([])
  const [dragging, setDragging] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [serverError, setServerError] = useState('')

  const files = selection.map(({ file }) => file)
  const total = totalFileBytes(files)
  const extensions = fileAccept.split(',')
  const invalidFile = files.find((file) => !file.size || !extensions.includes(`.${getExtension(file.name.trim())}`))
  const selectionError = total > uploadLimitBytes
    ? uploadSizeError(total, uploadLimitBytes)
    : invalidFile && (invalidFile.size ? `${invalidFile.name} is not an allowed file type.` : `${invalidFile.name} is empty.`)
  const error = selectionError || serverError

  function addFiles(incoming) {
    if (submitting || !incoming?.length) return
    const added = Array.from(incoming, (file) => ({ id: nextFileId.current++, file }))
    setSelection((current) => [...current, ...added])
    setServerError('')
  }

  async function upload() {
    if (submitting || selectionError || !files.length) return
    setSubmitting(true)
    setServerError('')
    try {
      await sendRequestFiles(axios.post, url, files)
      onDone()
      router.refresh()
    } catch (err) {
      const status = err?.response?.status
      setServerError(status === 413 && !err.response.data?.error
        ? `The upload could not be sent. You selected ${formatSize(total)} and the limit is ${formatSize(uploadLimitBytes)}.`
        : errorMessage(err))
      if (status === 409 || status === 404) router.refresh()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-3">
      <div
        onDragEnter={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return
          event.preventDefault()
          dragDepth.current += 1
          if (!submitting) setDragging(true)
        }}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return
          event.preventDefault()
          event.dataTransfer.dropEffect = submitting ? 'none' : 'copy'
        }}
        onDragLeave={() => {
          dragDepth.current = Math.max(0, dragDepth.current - 1)
          if (!dragDepth.current) setDragging(false)
        }}
        onDrop={(event) => {
          event.preventDefault()
          dragDepth.current = 0
          setDragging(false)
          addFiles(event.dataTransfer.files)
        }}
      >
        <input
          id={fieldId}
          type="file"
          multiple
          accept={fileAccept}
          disabled={submitting}
          aria-describedby={`${fieldId}-hint${error ? ` ${fieldId}-error` : ''}`}
          className="peer sr-only"
          onChange={(event) => {
            addFiles(event.currentTarget.files)
            event.currentTarget.value = ''
          }}
        />
        <label
          htmlFor={fieldId}
          className={`flex flex-wrap items-center justify-center gap-2 rounded-lg border border-dashed p-4 text-sm text-fp-portal-text-secondary
            peer-focus-visible:ring-2 peer-focus-visible:ring-fp-portal-accent-strong peer-disabled:opacity-60
            ${submitting ? 'cursor-wait' : 'cursor-pointer hover:bg-fp-portal-raised'}
            ${dragging ? 'border-fp-portal-accent-strong bg-fp-portal-raised' : 'border-fp-portal-border-control bg-fp-portal-surface'}`}
        >
          <Upload className="h-4 w-4" aria-hidden="true" />
          <span><span className="font-semibold text-fp-portal-text-primary">Choose files</span> or drag them here</span>
        </label>
      </div>
      <p id={`${fieldId}-hint`} className="text-xs text-fp-portal-text-muted">
        Up to {formatSize(uploadLimitBytes)} total. Images, PDF, ZIP, Word, Excel, PowerPoint, text or CSV.
      </p>

      {selection.length > 0 && (
        <>
          <ul aria-label="Selected files" className="divide-y divide-fp-portal-border rounded-lg border border-fp-portal-border">
            {selection.map(({ id, file }) => (
              <li key={id} className="flex items-center gap-3 p-2 sm:px-3">
                <span className="min-w-0 flex-1 text-sm text-fp-portal-text-primary [overflow-wrap:anywhere]">{file.name}</span>
                <span className="shrink-0 text-xs text-fp-portal-text-muted">{formatSize(file.size) || '0 B'}</span>
                <Button
                  variant="ghost"
                  disabled={submitting}
                  aria-label={`Remove ${file.name}`}
                  onClick={() => {
                    setSelection((current) => current.filter((entry) => entry.id !== id))
                    setServerError('')
                  }}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
          <p role="status" className="text-xs text-fp-portal-text-muted">
            {plural(selection.length, 'file')} selected · {formatSize(total) || '0 B'} total
          </p>
        </>
      )}

      {error && <p id={`${fieldId}-error`} role="alert" className="text-sm text-fp-portal-danger">{error}</p>}
      <Button variant="primary" icon={Upload} loading={submitting} disabled={!files.length || Boolean(selectionError)} onClick={upload}>
        {submitting ? 'Uploading files…' : 'Upload files'}
      </Button>
    </div>
  )
}

// ── One answered request (read-only) ────────────────────────────────────────
function AnsweredRow({ request }) {
  const anchor = requestAnchor(request.id)
  const accepted = request.status === 'ACCEPTED'
  const choice =
    request.type === 'APPROVAL' ? (request.approved ? 'You approved' : 'You asked for changes') : null

  return (
    <li id={anchor} tabIndex={-1} aria-labelledby={anchor + '-title'} className={`rounded-md py-3 first:pt-0 last:pb-0 ${portalRecordTarget}`}>
      <div className="flex items-start justify-between gap-3">
        <p id={anchor + '-title'} className="min-w-0 break-words text-sm font-medium text-fp-portal-text-primary">{request.title}</p>
        <Badge tone={accepted ? 'success' : 'neutral'}>{accepted ? 'Accepted' : 'Sent, awaiting review'}</Badge>
      </div>
      {choice && <p className="mt-1 text-sm text-fp-portal-text-secondary">{choice}</p>}
      {request.type === 'FILE' && request.fileName && (
        <ul aria-label="Uploaded files" className="mt-1 text-sm text-fp-portal-text-secondary">
          {[request, ...(request.additionalFiles ?? [])].map((file, index) => (
            <li key={index} className="[overflow-wrap:anywhere]">
              {file.fileName}{file.fileSize ? ` (${formatSize(file.fileSize)})` : ''}
            </li>
          ))}
        </ul>
      )}
      {request.answerText && (
        <p className="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-sm text-fp-portal-text-muted">
          {request.answerText}
        </p>
      )}
    </li>
  )
}

export default function ClientRequests({ requests, blocked, token, onHold = false, uploadLimitBytes, fileAccept }) {
  const open = requests.filter((r) => r.status === 'OPEN')
  const answered = requests.filter((r) => r.status !== 'OPEN')

  // Nothing was ever asked: render nothing, so existing portals look unchanged.
  if (requests.length === 0) return null

  // "Waiting N days" describes the CURRENT wait (oldest blocking item still
  // open), not the project's lifetime total, so it never overstates things.
  const waitingDays =
    blocked?.openBlockingCount > 0 && blocked.oldestOpenSince ? daysSince(blocked.oldestOpenSince) : 0

  return (
    <Card as="section" aria-labelledby="requests-title">
      <CardHeader
        icon={ClipboardList}
        titleId="requests-title"
        title={!onHold && open.length > 0 ? 'Needs your input' : 'Requests'}
        badge={open.length > 0 ? <Badge tone={onHold ? 'neutral' : 'accent'}>{open.length}</Badge> : null}
        aside={
          !onHold && waitingDays >= 1 && (
            <span className="flex shrink-0 items-center gap-1.5 pt-1 text-xs text-fp-portal-text-muted">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              Waiting {plural(waitingDays, 'day')}
            </span>
          )
        }
      />

      <CardBody>
        {open.length > 0 ? (
          <ul className="space-y-4">
            {open.map((request) => (
              <RequestCard
                key={request.id}
                request={request}
                token={token}
                onHold={onHold}
                uploadLimitBytes={uploadLimitBytes}
                fileAccept={fileAccept}
              />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fp-portal-text-secondary">You&apos;re all caught up. Thank you!</p>
        )}

        {answered.length > 0 && (
          <details className="group mt-5 border-t border-fp-portal-border pt-4">
            <summary
              className={`flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-lg text-sm font-semibold text-fp-portal-text-secondary hover:text-fp-portal-text-primary [&::-webkit-details-marker]:hidden ${focusRing}`}
            >
              <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden="true" />
              Answered ({answered.length})
            </summary>
            <ul className="mt-3 divide-y divide-fp-portal-border">
              {answered.map((request) => (
                <AnsweredRow key={request.id} request={request} />
              ))}
            </ul>
          </details>
        )}
      </CardBody>
    </Card>
  )
}
