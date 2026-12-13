// components/dashboard/invoices/InvoiceList.jsx
'use client'

// Displays the list of invoices for a project.
// Shows status badge, amount, due date, and a link to the Stripe payment page.
//
// Props:
//   invoices — array of invoice objects from Prisma
//   onCancel — function(invoiceId) — called when freelancer cancels an invoice
//   canEdit  — NEW — boolean, from the matrix's 'editInvoices' action.
//              true for Owner/Admin only. Gates ONLY the Cancel button —
//              Copy link and Preview stay available to a PM (viewInvoices:
//              true), since those are read actions, not edits.

import { useState } from 'react'
import { ExternalLink, XCircle, Loader2, Copy, CheckCircle2 } from 'lucide-react'
import axios from 'axios'
import PaymentReportReview from './PaymentReportReview'

const statusConfig = {
  UNPAID: {
    label: 'Unpaid',
    className: 'bg-amber-50 text-amber-700',
  },
  PAYMENT_REPORTED: {
    label: 'Payment reported',
    className: 'text-fp-warning',
  },
  PAID: {
    label: 'Paid',
    className: 'bg-emerald-50 text-emerald-700',
  },
  CANCELLED: {
    label: 'Cancelled',
    className: 'bg-gray-100 text-gray-500',
  },
}

// Formats a number as currency.
// e.g. formatCurrency(2500, 'USD') → "$2,500.00"
// Intl.NumberFormat is built into JavaScript — no library needed.
function formatCurrency(amount, currency) {
  return new Intl.NumberFormat('en-US', {
    style:    'currency',
    currency: currency ?? 'USD',
  }).format(amount)
}

function formatDate(date) {
  if (!date) return null
  return new Date(date).toLocaleDateString('en-GB', {
    day:   'numeric',
    month: 'short',
    year:  'numeric',
  })
}

// Individual invoice row
function InvoiceRow({ invoice, onCancel, canEdit, workspaceId }) {
  const [isCancelling, setIsCancelling] = useState(false)
  const [copied,       setCopied]       = useState(false)
  const status = statusConfig[invoice.status] ?? statusConfig.UNPAID

  const handleCancel = async () => {
    // NEW — guard the function too, not just the button below.
    if (!canEdit) return
    if (!confirm(`Cancel invoice ${invoice.number}? This cannot be undone.`)) return
    setIsCancelling(true)
    try {
      await axios.patch(`/api/invoices/${invoice.id}`, { status: 'CANCELLED' })
      onCancel(invoice.id)
    } catch {
      alert('Failed to cancel invoice. Please try again.')
    } finally {
      setIsCancelling(false)
    }
  }

  const copyPaymentLink = async () => {
    // BUG FIX: clipboard API can fail on HTTP (non-HTTPS) or in certain browsers.
    // Always wrap in try/catch to avoid an unhandled promise rejection crashing the UI.
    try {
      await navigator.clipboard.writeText(invoice.stripePaymentLinkUrl ?? invoice.paymentUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Fallback: select + copy for older browsers
      alert('Could not copy automatically. URL: ' + (invoice.stripePaymentLinkUrl ?? invoice.paymentUrl))
    }
  }

  return (
    <div className={`bg-fp-base rounded-2xl p-4 ${
      invoice.status === 'CANCELLED' ? 'opacity-50' : ''
    }`}>

      {/* Top row — number + status + amount */}
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="min-w-0 flex-1 sm:min-w-auto sm:flex-initial">
          <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
            <p className="text-sm font-bold text-gray-400">{invoice.number}</p>
            <span className={`whitespace-nowrap text-xs bg-transparent font-bold px-2 py-0.5 rounded-full sm:whitespace-normal sm:text-[13px] sm:leading-normal ${status.className}`}>
              {status.label}
            </span>
          </div>
          {invoice.bankTransferReference && (
            <p className="mt-0.5 break-words text-xs text-fp-text-secondary sm:wrap-normal">Reference {invoice.bankTransferReference}</p>
          )}
          {invoice.milestone && (
            <p className="break-words text-xs text-gray-400 mt-0.5 sm:wrap-normal">
              For: {invoice.milestone.title}
            </p>
          )}
          {invoice.note && (
            <p className="break-words text-xs text-gray-500 mt-1 sm:wrap-normal">&quot;{invoice.note}&quot;</p>
          )}
        </div>
        <p className="text-base font-bold text-gray-400 shrink-0 tabular-nums sm:normal-nums">
          {formatCurrency(invoice.amount, invoice.currency)}
        </p>
      </div>

      {/* Bottom row — due date + actions */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-3">
          {invoice.dueDate && (
            <p className="text-xs text-gray-400">
              Due {formatDate(invoice.dueDate)}
            </p>
          )}
          {invoice.paidAt && (
            <p className="text-xs text-emerald-600 font-medium">
              Paid {formatDate(invoice.paidAt)}
            </p>
          )}
        </div>

        {/* Actions — only shown for UNPAID invoices */}
        {invoice.status === 'UNPAID' && (
          <div className="flex w-full items-center gap-2 sm:w-auto">

            {/* Copy payment link — unchanged, available regardless of
                canEdit. This is a read action: it copies a link that
                already exists, it doesn't change invoice state. A PM
                with view-only invoice access should still be able to
                grab the link to send to the client themselves. */}
            {(invoice.stripePaymentLinkUrl || invoice.paymentUrl) && (
              <button
                onClick={copyPaymentLink}
                className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-fp-border text-xs font-medium sm:h-auto sm:flex-none sm:justify-start sm:rounded-none sm:border-0 text-gray-500 hover:text-indigo-600 transition-colors"
                title="Copy payment link"
              >
                {copied
                  ? <><CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> Copied</>
                  : <><Copy         className="w-3.5 h-3.5" /> Copy link</>
                }
              </button>
            )}

            {/* Open in Stripe — unchanged, same reasoning as Copy link. */}
            {(invoice.stripePaymentLinkUrl || invoice.paymentUrl) && (
              <a
                href={invoice.stripePaymentLinkUrl ?? invoice.paymentUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-fp-border text-xs font-medium sm:h-auto sm:flex-none sm:justify-start sm:rounded-none sm:border-0 text-gray-500 hover:text-indigo-600 transition-colors"
                title="Open payment page"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Preview
              </a>
            )}

            {/* CHANGED — Cancel is the one action that actually
                changes invoice state (editInvoices), so it's the only
                one hidden without canEdit. A PM sees the invoice,
                sees the payment link, just can't cancel it. */}
            {canEdit && (
              <button
                onClick={handleCancel}
                disabled={isCancelling}
                className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-fp-border text-xs font-medium sm:h-auto sm:flex-none sm:justify-start sm:rounded-none sm:border-0 text-gray-400 hover:text-red-500 transition-colors"
                title="Cancel this invoice"
              >
                {isCancelling
                  ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  : <XCircle className="w-3.5 h-3.5" />
                }
                Cancel
              </button>
            )}
          </div>
        )}
      </div>
      {invoice.status === 'PAYMENT_REPORTED' && invoice.paymentReports?.[0] && (
        <PaymentReportReview key={invoice.paymentReports[0].id}
          invoiceId={invoice.id} workspaceId={workspaceId} report={invoice.paymentReports[0]} />
      )}
    </div>
  )
}

export default function InvoiceList({ invoices = [], onCancel, canEdit = false, workspaceId }) {
  if (invoices.length === 0) {
    return (
      <div className="text-center py-10 bg-fp-base rounded-2xl">
        <p className="text-sm text-gray-400">No invoices yet.</p>
        {/* CHANGED — the old copy assumed the reader can create one.
            A PM sees this same empty state and shouldn't be told to
            click a button that isn't there for them. */}
        <p className="text-xs text-gray-400 mt-1">
          {canEdit
            ? 'Create your first invoice using the button above.'
            : 'No invoices have been created for this project yet.'}
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {invoices.map((invoice) => (
        <InvoiceRow
          key={invoice.id}
          invoice={invoice}
          onCancel={onCancel}
          canEdit={canEdit}
          workspaceId={workspaceId}
        />
      ))}
    </div>
  )
}
