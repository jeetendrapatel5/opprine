// components/portal/InvoicePanel.jsx
// The client's invoices.
//
// Refresh while invoices are unpaid so provider confirmations reach the panel.
'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CalendarClock, CheckCircle2, ExternalLink, Landmark, Receipt } from 'lucide-react'
import { formatDate } from '@/components/dashboard/requests/request-format'
import { formatCurrency, summarizeInvoices } from '@/lib/portal-format'
import { invoiceAnchor } from '@/lib/portal-record-links'
import { portalRecordTarget } from './overview-styles'
import { Badge, Button, Card, CardBody, EmptyState, controlClass } from './ui'

function isOverdue(date) {
  if (!date) return false
  return new Date(date) < new Date()
}

const PAYMENT_MESSAGES = {
  cancelled: 'Checkout was cancelled. You can try again when ready.',
  pending: 'Payment is awaiting confirmation. If you were charged, give the provider time to confirm it.',
  error: 'PayPal could not confirm the payment. Contact the sender if you were charged.',
}

const BANK_TRANSFER_MESSAGES = {
  TEST_INVOICE: 'This is a test invoice. Use a live invoice to view bank transfer details.',
  CURRENCY_MISMATCH: 'Bank transfer is unavailable in this invoice’s currency. Contact the sender for payment options.',
  LINK_NEEDS_UPDATE: 'This link needs an update before it can show bank details. Contact the sender for payment options.',
  CHECKOUT_OPEN: 'Online checkout is still being prepared. Check this invoice again shortly.',
}

let razorpayScript

function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve()
  if (!razorpayScript) {
    razorpayScript = new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://checkout.razorpay.com/v1/checkout.js'
      script.async = true
      script.referrerPolicy = 'no-referrer'
      script.onload = resolve
      script.onerror = () => {
        razorpayScript = undefined
        script.remove()
        reject(new Error('Razorpay checkout could not load. Please try again.'))
      }
      document.head.appendChild(script)
    })
  }
  return razorpayScript
}

function InvoiceCheckoutButton({ token, invoiceId }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [pendingPayment, setPendingPayment] = useState(null)

  async function checkoutRequest(body) {
    const path = `/api/portal/${encodeURIComponent(token)}/invoices/${encodeURIComponent(invoiceId)}/checkout`
    const response = await fetch(path, {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const result = await response.json().catch(() => null)
    if (!response.ok || !result) throw new Error(result?.error ?? 'Checkout is unavailable. Please try again.')
    return result
  }

  async function confirmPayment(payment) {
    setBusy(true)
    setError('')
    setPendingPayment(payment)
    try {
      await checkoutRequest(payment)
      router.refresh()
    } catch (error) {
      setError(error.message)
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  async function handleCheckout() {
    if (pendingPayment) {
      await confirmPayment(pendingPayment)
      return
    }
    setBusy(true)
    setError('')
    try {
      const checkout = await checkoutRequest({ action: 'start' })
      if (checkout.provider === 'PAYPAL') {
        window.location.assign(checkout.approvalUrl)
        return
      }
      await loadRazorpay()
      const razorpay = new window.Razorpay({
        key: checkout.keyId,
        order_id: checkout.orderId,
        modal: { ondismiss: () => setBusy(false) },
        handler: (payment) => confirmPayment({
          action: 'confirm',
          orderId: payment.razorpay_order_id,
          paymentId: payment.razorpay_payment_id,
          signature: payment.razorpay_signature,
        }),
      })
      razorpay.open()
    } catch (error) {
      setError(error.message)
      setBusy(false)
      router.refresh()
    }
  }

  return (
    <div className="mt-4 space-y-2">
      <Button variant="primary" icon={ExternalLink} loading={busy} className="w-full" onClick={handleCheckout}>
        {pendingPayment ? (busy ? 'Checking payment…' : 'Check payment status') : (busy ? 'Opening checkout…' : 'Pay now')}
      </Button>
      {error && <p role="alert" className="text-sm text-fp-portal-danger">{error}</p>}
    </div>
  )
}

function ReportPayment({ invoiceId, token }) {
  const router = useRouter()
  const reportId = useRef(null)
  const [isOpen, setIsOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState('')

  async function submit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const proof = form.get('proof')
    if (proof?.size > 4 * 1024 * 1024) {
      setError('The proof file must be 4 MB or smaller.')
      return
    }
    setBusy(true)
    setError('')
    try {
      reportId.current ??= crypto.randomUUID()
      form.set('reportId', reportId.current)
      const path = `/api/portal/${encodeURIComponent(token)}/invoices/${encodeURIComponent(invoiceId)}/payment-report`
      const response = await fetch(path, { method: 'POST', body: form, cache: 'no-store' })
      const data = await response.json().catch(() => null)
      if (!response.ok || !data) throw new Error(data?.error ?? 'The payment report could not be saved. Try again.')
      if (data.status !== 'PAID' && data.status !== 'PAYMENT_REPORTED') {
        reportId.current = null
        throw new Error('This report has already been reviewed. Check the invoice and try again if needed.')
      }
      setSubmitted(true)
      router.refresh()
    } catch (error) {
      setError(error.message)
    } finally {
      setBusy(false)
    }
  }

  if (submitted) return <p role="status">Your payment report was received.</p>
  if (!isOpen) return <Button className="w-full" onClick={() => setIsOpen(true)}>I’ve paid</Button>

  return (
    <form className="space-y-3" onSubmit={submit}>
      <label className="block space-y-1">
        <span>Transaction reference or UTR (optional)</span>
        <input type="text" name="transactionReference" className={controlClass} maxLength={100} disabled={busy} />
      </label>
      <label className="block space-y-1">
        <span>Proof of payment (optional)</span>
        <input type="file" name="proof" accept=".pdf,.png,.jpg,.jpeg" className={controlClass} disabled={busy} />
        <span className="block text-xs text-fp-portal-text-muted">PDF, PNG, or JPG up to 4 MB.</span>
      </label>
      {error && <p role="alert" className="text-fp-portal-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" loading={busy}>{busy ? 'Sending…' : 'Report payment'}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => { setIsOpen(false); setError('') }}>Cancel</Button>
      </div>
    </form>
  )
}

function BankTransfer({ invoice, token }) {
  const [details, setDetails] = useState(null)
  const [revealNotice, setRevealNotice] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function toggleDetails() {
    if (details) {
      setDetails(null)
      return
    }
    setBusy(true)
    setError('')
    try {
      const path = `/api/portal/${encodeURIComponent(token)}/invoices/${encodeURIComponent(invoice.id)}/bank-transfer`
      const response = await fetch(path, {
        method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
      })
      const data = await response.json().catch(() => null)
      if (!response.ok || !data) throw new Error(data?.error ?? 'Bank details could not be loaded. Please try again.')
      setRevealNotice(response.headers.get('x-invoice-bank-details-changed') === '1')
      setDetails(data)
    } catch (error) {
      setError(error.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-4 space-y-3">
      <Button variant="primary" icon={Landmark} loading={busy} className="w-full" onClick={toggleDetails}
        aria-expanded={Boolean(details)} aria-controls={`bank-transfer-${invoice.id}`}>
        {busy ? 'Loading bank details…' : details ? 'Hide bank details' : 'Pay by bank transfer'}
      </Button>
      {error && <p role="alert" className="text-sm text-fp-portal-danger">{error}</p>}
      <div id={`bank-transfer-${invoice.id}`} hidden={!details}>
        {details && (
          <div className="space-y-3 rounded-xl bg-fp-portal-bg p-3 text-sm text-fp-portal-text-secondary">
            {revealNotice && !invoice.hasBankNotice && <BankChangeNotice />}
            <p>Send <strong>{formatCurrency(invoice.amount, invoice.currency)}</strong> to this account.
              Use <strong className="font-mono">{invoice.bankTransferReference}</strong> as your transfer reference.</p>
            <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div><dt>Account holder</dt><dd className="break-words font-medium">{details.accountHolderName}</dd></div>
              <div><dt>Bank</dt><dd className="break-words font-medium">{details.bankName}</dd></div>
              <div><dt>Account number</dt><dd className="break-words font-mono font-medium">{details.accountNumber}</dd></div>
              {details.routingCode && (
                <div><dt>Routing / IFSC / SWIFT</dt><dd className="break-words font-mono font-medium">{details.routingCode}</dd></div>
              )}
              <div><dt>Currency</dt><dd className="font-medium">{details.currency}</dd></div>
            </dl>
            <ReportPayment invoiceId={invoice.id} token={token} />
          </div>
        )}
      </div>
    </div>
  )
}

function BankChangeNotice() {
  return <p role="status" className="mt-3 rounded-xl border border-fp-portal-border bg-fp-portal-bg p-3 text-sm font-medium text-fp-portal-text-primary">
    The bank payment details changed. Confirm them with the sender before paying by bank transfer.
  </p>
}

function InvoiceRow({ invoice, onHold, token, isRequested, paymentResult }) {
  const anchor = invoiceAnchor(invoice.id)
  const isPaid = invoice.status === 'PAID'
  const isReported = invoice.status === 'PAYMENT_REPORTED'
  const overdue = !onHold && !isPaid && !isReported && isOverdue(invoice.dueDate)
  const rejectionNote = invoice.paymentRejectionNote

  return (
    <li id={anchor} tabIndex={-1} aria-labelledby={anchor + '-title'} className={`rounded-lg border bg-fp-portal-surface p-5 tabular-nums ${portalRecordTarget} ${isRequested ? 'border-fp-portal-accent' : 'border-fp-portal-border'}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p id={anchor + '-title'} className="truncate font-mono text-sm font-semibold text-fp-portal-text-primary">{invoice.number}</p>
          {invoice.bankTransferReference && (
            <p className="mt-0.5 text-xs text-fp-portal-text-muted">Reference {invoice.bankTransferReference}</p>
          )}
          {invoice.milestone?.title && (
            <p className="mt-0.5 truncate text-xs text-fp-portal-text-muted">{invoice.milestone.title}</p>
          )}
        </div>

        <div className="flex flex-wrap justify-end gap-1.5">
          {invoice.paymentMode === 'TEST' && <Badge tone="neutral">Test invoice</Badge>}
          {isPaid
            ? <Badge tone="success">Paid</Badge>
            : <Badge tone={overdue ? 'danger' : 'accent'}>{isReported ? 'Payment reported' : overdue ? 'Overdue' : 'Unpaid'}</Badge>}
        </div>
      </div>

      <p
        className={`mt-3 font-display text-3xl font-medium tabular-nums ${
          isPaid ? 'text-fp-portal-text-muted' : 'text-fp-portal-text-primary'
        }`}
      >
        {formatCurrency(invoice.amount, invoice.currency)}
      </p>

      {invoice.note && <p className="mt-2 text-sm leading-relaxed text-fp-portal-text-secondary">{invoice.note}</p>}

      {isPaid && invoice.paidAt && (
        <p className="mt-2 text-xs text-fp-portal-success">Paid on {formatDate(invoice.paidAt)}</p>
      )}
      {!isPaid && invoice.dueDate && (
        <p
          className={`mt-2 flex items-center gap-1.5 text-xs ${
            overdue ? 'font-medium text-fp-portal-danger' : 'text-fp-portal-text-muted'
          }`}
        >
          <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
          {overdue ? 'Was due' : 'Due'} {formatDate(invoice.dueDate)}
        </p>
      )}

      {!onHold && !isPaid && invoice.stripePaymentLinkUrl && (
        <Button
          variant="primary"
          icon={ExternalLink}
          href={invoice.stripePaymentLinkUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-4 w-full"
        >
          Pay now
        </Button>
      )}
      {!onHold && !isPaid && invoice.canPayOnline && <InvoiceCheckoutButton token={token} invoiceId={invoice.id} />}
      {invoice.hasBankNotice && <BankChangeNotice />}
      {invoice.canPayByBank && (
        <BankTransfer key={`${invoice.bankRevision ?? 'initial'}:${invoice.hasBankNotice}`} invoice={invoice} token={token} />
      )}
      {invoice.checkoutNeedsReview && (
        <p role="status" className="mt-4 rounded-xl bg-fp-portal-bg p-3 text-sm text-fp-portal-text-secondary">
          An earlier checkout needs to be resolved. Contact the sender to confirm its status before paying again.
        </p>
      )}
      {!onHold && !isPaid && !isReported && !invoice.stripePaymentLinkUrl && !invoice.canPayOnline && !invoice.canPayByBank && !invoice.checkoutNeedsReview && (
        <p className="mt-4 rounded-xl bg-fp-portal-bg px-3 py-2 text-sm text-fp-portal-text-secondary">
          {BANK_TRANSFER_MESSAGES[invoice.bankTransferBlocker] ?? 'Contact the sender for bank transfer instructions.'}
        </p>
      )}
      {isReported && (
        <p role="status" className="mt-4 text-sm text-fp-portal-text-secondary">
          The sender is reviewing your payment. You do not need to pay again while it is under review.
        </p>
      )}
      {!isPaid && !isReported && rejectionNote && (
        <div className="mt-4 rounded-xl bg-fp-portal-bg p-3 text-sm text-fp-portal-text-secondary">
          <p className="font-semibold">The sender could not confirm your bank transfer</p>
          <p className="mt-1 whitespace-pre-wrap break-words">{rejectionNote}</p>
        </div>
      )}
      {isRequested && !isPaid && Object.hasOwn(PAYMENT_MESSAGES, paymentResult) && (
        <p role="status" className="mt-3 text-sm text-fp-portal-text-secondary">{PAYMENT_MESSAGES[paymentResult]}</p>
      )}

      {isPaid && (
        <p className="mt-4 flex items-center justify-center gap-2 rounded-xl bg-fp-portal-success/8 py-2.5 text-sm font-semibold text-fp-portal-success">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          Payment received
        </p>
      )}
    </li>
  )
}

export default function InvoicePanel({ invoices = [], onHold = false, token, requestedInvoiceId, paymentResult }) {
  const router = useRouter()

  const hasUnpaid = invoices.some((inv) => inv.status === 'UNPAID' || inv.status === 'PAYMENT_REPORTED')

  useEffect(() => {
    if (!hasUnpaid) return

    const interval = setInterval(() => {
      router.refresh()
    }, 15_000)

    return () => clearInterval(interval)
  }, [hasUnpaid, router])

  // Clients don't need to see administrative cancellations.
  const visible = invoices.filter((inv) => inv.status !== 'CANCELLED')

  if (visible.length === 0) {
    return (
      <Card as="section" aria-label="Invoices">
        <CardBody>
          <EmptyState icon={Receipt} title="No invoices yet" description="Invoices will appear here when they are issued." />
        </CardBody>
      </Card>
    )
  }

  const { overdueCount, outstandingText, paidText } = summarizeInvoices(visible)

  const tiles = [
    { label: 'Outstanding', value: outstandingText, hint: onHold ? null : overdueCount ? `${overdueCount} overdue` : 'Nothing overdue', warn: !onHold && overdueCount > 0 },
    { label: 'Paid', value: paidText, hint: 'Payments received' },
  ]

  return (
    <section aria-label="Invoices" className="space-y-5">
      <dl className="grid gap-4 sm:grid-cols-2">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-lg border border-fp-portal-border bg-fp-portal-surface p-5 tabular-nums">
            <dt className="text-xs text-fp-portal-text-muted">{t.label}</dt>
            <dd className="mt-2 font-display text-3xl font-medium tabular-nums text-fp-portal-text-primary">{t.value}</dd>
            {t.hint && <p className={`mt-1 text-xs ${t.warn ? 'font-medium text-fp-portal-danger' : 'text-fp-portal-text-secondary'}`}>
              {t.hint}
            </p>}
          </div>
        ))}
      </dl>

      <ul className="grid gap-4 md:grid-cols-2">
        {visible.map((invoice) => (
          <InvoiceRow key={invoice.id} invoice={invoice} onHold={onHold} token={token}
            isRequested={invoice.id === requestedInvoiceId} paymentResult={paymentResult} />
        ))}
      </ul>
    </section>
  )
}
