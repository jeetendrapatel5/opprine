'use client'

import { useId, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toDateInput } from '@/components/dashboard/requests/request-format'
import DueDatePicker from '@/components/dashboard/requests/DueDatePicker'
import { Button } from '@/components/ui/button'

export default function ProjectScheduleSettings({ projectId, startDate, targetDeliveryDate }) {
  const id = useId()
  const router = useRouter()
  const [saved, setSaved] = useState({ startDate, targetDeliveryDate })
  const [draft, setDraft] = useState(saved)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const changed = draft.startDate !== saved.startDate || draft.targetDeliveryDate !== saved.targetDeliveryDate
  const invalidOrder = Boolean(draft.startDate && draft.targetDeliveryDate && draft.targetDeliveryDate < draft.startDate)
  const orderErrorId = id + '-date-order'

  function change(field, value) {
    setDraft((current) => ({ ...current, [field]: value }))
    setError('')
    setSuccess(false)
  }

  async function submit(event) {
    event.preventDefault()
    if (!changed || pending || invalidOrder) return
    setPending(true)
    setError('')
    setSuccess(false)

    const patch = {}
    if (draft.startDate !== saved.startDate) patch.startDate = draft.startDate || null
    if (draft.targetDeliveryDate !== saved.targetDeliveryDate) patch.targetDeliveryDate = draft.targetDeliveryDate || null
    const fallback = 'Could not save the project dates. Please try again.'

    try {
      const response = await fetch('/api/projects/' + encodeURIComponent(projectId), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      const result = await response.json()
      if (!response.ok) {
        setError(typeof result?.error === 'string' ? result.error : fallback)
        return
      }
      const dates = {
        startDate: toDateInput(result.startDate),
        targetDeliveryDate: toDateInput(result.targetDeliveryDate),
      }
      setSaved(dates)
      setDraft(dates)
      setSuccess(true)
      router.refresh()
    } catch {
      setError(fallback)
    } finally {
      setPending(false)
    }
  }

  return (
    <section aria-labelledby={id + '-heading'} className="border-t border-fp-border px-6 py-5">
      <h3 id={id + '-heading'} className="text-sm font-semibold text-fp-text-primary">Project settings</h3>
      <p className="mt-1 text-sm text-fp-text-secondary">Both dates are optional and appear in the client portal.</p>
      <form onSubmit={submit} aria-busy={pending} className="mt-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <DueDatePicker
            id={id + '-start'}
            label="Start date"
            minimal
            minDate="0001-01-01"
            maxDate="9999-12-31"
            value={draft.startDate}
            onChange={(value) => change('startDate', value)}
            disabled={pending}
          />
          <DueDatePicker
            id={id + '-delivery'}
            label="Target delivery date"
            minimal
            minDate={draft.startDate || '0001-01-01'}
            maxDate="9999-12-31"
            value={draft.targetDeliveryDate}
            onChange={(value) => change('targetDeliveryDate', value)}
            disabled={pending}
            invalid={invalidOrder}
            describedBy={invalidOrder ? orderErrorId : undefined}
          />
        </div>
        {invalidOrder && <p id={orderErrorId} role="alert" className="text-sm text-fp-danger">Target delivery date must be on or after the start date.</p>}
        {error && <p role="alert" className="text-sm text-fp-danger">{error}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={pending || !changed || invalidOrder} className="h-10 cursor-pointer rounded-lg bg-fp-accent px-3 text-xs font-semibold text-fp-base hover:bg-fp-accent-hover focus-visible:ring-fp-accent motion-reduce:transition-none">
            {pending ? 'Saving…' : 'Save dates'}
          </Button>
          {success && <p role="status" className="text-sm text-fp-success">Dates saved.</p>}
        </div>
      </form>
    </section>
  )
}
