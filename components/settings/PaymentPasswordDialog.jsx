'use client'

import { useEffect, useId, useRef, useState } from 'react'

const FIELD = 'w-full rounded-lg border border-fp-border bg-fp-base px-3 py-2 text-sm text-fp-text-primary focus-visible:outline-2 focus-visible:outline-fp-accent'
const BUTTON = 'cursor-pointer rounded-lg px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fp-accent disabled:cursor-not-allowed disabled:opacity-60'

export default function PaymentPasswordDialog({ title, description, needsSecret, onConfirm, onClose }) {
  const dialog = useRef(null)
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  async function confirm(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const password = event.currentTarget.elements.namedItem('password')
    password.value = ''
    setBusy(true)
    setError('')
    try {
      await onConfirm(form.get('password'), form.get('secret'))
    } catch (error) {
      setError(error.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby={id} onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}
      className="m-auto w-full max-w-sm rounded-xl border border-fp-border bg-fp-surface p-5 text-fp-text-primary backdrop:bg-fp-base/80">
      <form method="post" onSubmit={confirm} className="space-y-4">
        <div className="space-y-1">
          <h2 id={id} className="text-base font-semibold">{title}</h2>
          {description && <p className="text-sm text-fp-text-secondary">{description}</p>}
        </div>
        {needsSecret && (
          <label className="block space-y-1 text-sm text-fp-text-secondary">
            <span>Provider secret for the existing key</span>
            <input name="secret" type="password" maxLength={1024} required disabled={busy} autoComplete="off" className={FIELD} />
          </label>
        )}
        <label className="block space-y-1 text-sm text-fp-text-secondary">
          <span>Current Opprine password</span>
          <input name="password" type="password" required disabled={busy} autoComplete="current-password" className={FIELD} />
        </label>
        {error && <p role="alert" className="text-sm text-fp-danger">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy} className={`${BUTTON} bg-fp-accent-muted text-fp-accent hover:bg-fp-accent/15`}>
            {busy ? 'Confirming…' : 'Confirm'}
          </button>
          <button type="button" disabled={busy} onClick={onClose} className={`${BUTTON} text-fp-text-secondary hover:bg-fp-surface-hover`}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  )
}
