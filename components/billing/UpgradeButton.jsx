'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { BILLING_SUCCESS_PATH } from '@/lib/billing/paths'
import { buttonStyles, Spinner, StatusDot } from './ui'

const RAZORPAY_SCRIPT_SRC = 'https://checkout.razorpay.com/v1/checkout.js'

function loadRazorpayScript() {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') {
      reject(new Error('Razorpay checkout can only load in the browser.'))
      return
    }
    if (window.Razorpay) {
      resolve()
      return
    }
    const existing = document.querySelector(`script[src="${RAZORPAY_SCRIPT_SRC}"]`)
    if (existing) {
      existing.addEventListener('load', () => resolve())
      existing.addEventListener('error', () => reject(new Error('Failed to load Razorpay checkout script.')))
      return
    }
    const script = document.createElement('script')
    script.src = RAZORPAY_SCRIPT_SRC
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Failed to load Razorpay checkout script.'))
    document.body.appendChild(script)
  })
}

export default function UpgradeButton({
  plan,
  displayName,
  billingCycle, // 'MONTHLY' | 'YEARLY'
  currency = 'INR', // 'INR' | 'USD' | 'EUR'
  prefill, // { name, email } — optional
  variant = 'primary', // 'primary' | 'secondary' — look only, no logic
  className = '',
}) {
  const [status, setStatus] = useState('idle')
  const [errorMessage, setErrorMessage] = useState('')
  const isMounted = useRef(true)

  useEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
    }
  }, [])

  const handleClick = useCallback(async () => {
    setStatus('opening')
    setErrorMessage('')

    try {
      await loadRazorpayScript()

      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan, billingCycle, currency }),
      })
      const data = await res.json()

      if (!res.ok) {
        throw new Error(data?.error || 'Could not start checkout. Please try again.')
      }

      const { subscriptionId, razorpayKeyId } = data

      const rzp = new window.Razorpay({
        key: razorpayKeyId,
        subscription_id: subscriptionId,
        name: 'Opprine',
        description: `${displayName} plan — ${billingCycle === 'YEARLY' ? 'yearly' : 'monthly'}`,
        prefill: {
          name: prefill?.name || '',
          email: prefill?.email || '',
        },
        theme: { color: '#0D1117' },
        handler: () => {
          if (isMounted.current) window.location.assign(BILLING_SUCCESS_PATH)
        },
        modal: {
          ondismiss: () => {
            // User closed the popup without paying — just go back to idle.
            if (isMounted.current) setStatus('idle')
          },
        },
      })

      rzp.on('payment.failed', (response) => {
        if (!isMounted.current) return
        setStatus('error')
        setErrorMessage(
          response?.error?.description || 'Payment failed. No charge was made — you can try again.'
        )
      })

      rzp.open()
    } catch (err) {
      if (!isMounted.current) return
      setStatus('error')
      setErrorMessage(err.message || 'Something went wrong starting checkout.')
    }
  }, [plan, displayName, billingCycle, currency, prefill])

  return (
    <div className={className}>
      <button
        type="button"
        onClick={handleClick}
        disabled={status === 'opening'}
        aria-busy={status === 'opening'}
        className={`${variant === 'secondary' ? buttonStyles.secondary : buttonStyles.primary} w-full`}
      >
        {status === 'opening' ? (
          <>
            <Spinner />
            Opening secure checkout…
          </>
        ) : (
          `Upgrade to ${displayName}`
        )}
      </button>
      {status === 'error' && (
        <p role="alert" className="mt-3 flex gap-2 text-xs leading-5 text-fp-text-secondary">
          <StatusDot tone="danger" className="mt-1.5" />
          <span>{errorMessage}</span>
        </p>
      )}
    </div>
  )
}