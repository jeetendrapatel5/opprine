'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { DASHBOARD_PATH, PRICING_PATH } from '@/lib/billing/paths'
import { buttonStyles } from './ui'

const POLL_INTERVAL_MS = 2000
const MAX_CHECKS = 15

export default function PaymentStatus() {
  const [check, setCheck] = useState(0)
  const [waiting, setWaiting] = useState(true)

  useEffect(() => {
    const controller = new AbortController()
    let timer
    let checks = 0

    async function poll() {
      try {
        const response = await fetch('/api/billing/status', { cache: 'no-store', signal: controller.signal })
        if (response.status === 401) {
          window.location.replace('/signin')
          return
        }
        if (response.ok) {
          const billing = await response.json()
          if (!controller.signal.aborted && billing.active === true) {
            window.location.replace(DASHBOARD_PATH)
            return
          }
        }
      } catch {
        // Transient network errors can be retried without repeating checkout.
      }

      if (controller.signal.aborted) return
      if (++checks < MAX_CHECKS) timer = setTimeout(poll, POLL_INTERVAL_MS)
      else setWaiting(false)
    }

    poll()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [check])

  return (
    <section aria-labelledby="payment-status" className="mx-auto max-w-lg rounded-2xl border border-fp-text-primary/10 bg-fp-surface p-6 sm:p-8">
      <h1 id="payment-status" className="text-2xl font-semibold tracking-tight text-fp-text-primary">
        {waiting ? 'Checking your subscription' : 'Subscription still unconfirmed'}
      </h1>
      <p role="status" className="mt-3 text-sm text-fp-text-secondary">
        {waiting
          ? 'We are waiting for payment confirmation. This page will open your dashboard when the workspace is active.'
          : 'You can check again without starting another payment.'}
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        {!waiting && (
          <button type="button" className={buttonStyles.primary} onClick={() => {
            setWaiting(true)
            setCheck((value) => value + 1)
          }}>
            Check again
          </button>
        )}
        <Link href={PRICING_PATH} className={buttonStyles.secondary}>Back to billing</Link>
      </div>
    </section>
  )
}
