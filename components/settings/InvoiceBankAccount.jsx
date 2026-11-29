'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import PaymentPasswordDialog from './PaymentPasswordDialog'

async function requestAccounts(workspaceId, { signal, accountId, password } = {}) {
  const saving = accountId !== undefined
  const response = await fetch('/api/bank-accounts/invoice-account', {
    method: saving ? 'PUT' : 'GET',
    headers: {
      'x-active-workspace-id': workspaceId,
      ...(saving && { 'Content-Type': 'application/json' }),
    },
    body: saving ? JSON.stringify({ accountId, password }) : undefined,
    signal,
    cache: 'no-store',
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !Array.isArray(data)) {
    throw new Error(data?.error ?? 'Could not load or save the invoice account. Try again.')
  }
  return data
}

export default function InvoiceBankAccount({ workspaceId, fieldClass, buttonClass }) {
  const [accounts, setAccounts] = useState(null)
  const [accountId, setAccountId] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [loadVersion, setLoadVersion] = useState(0)
  const currentId = accounts?.find((account) => account.isInvoiceAccount)?.id ?? ''

  useEffect(() => {
    const controller = new AbortController()
    requestAccounts(workspaceId, { signal: controller.signal })
      .then((items) => {
        if (controller.signal.aborted) return
        setAccounts(items)
        setAccountId(items.find((account) => account.isInvoiceAccount)?.id ?? '')
        setError('')
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message)
      })
    return () => controller.abort()
  }, [workspaceId, loadVersion])

  async function saveAccount(password) {
    setBusy(true)
    setError('')
    setSaved('')
    try {
      const items = await requestAccounts(workspaceId, { accountId: accountId || null, password })
      setAccounts(items)
      const current = items.find((account) => account.isInvoiceAccount)
      setAccountId(current?.id ?? '')
      setSaved(current ? 'Invoice bank account saved.' : 'Invoice bank account removed.')
      setConfirming(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby="invoice-bank-account-heading" className="space-y-3 rounded-xl border border-fp-border bg-fp-surface p-4">
      <h2 id="invoice-bank-account-heading" className="text-sm font-semibold text-fp-text-primary">Invoice bank account</h2>
      <p id="invoice-bank-account-help" className="text-sm text-fp-text-secondary">
        Clients can reveal this account on live, unpaid invoices in the account’s currency when online checkout is unavailable.
      </p>
      {error && <p role="alert" className="text-sm text-fp-danger">{error}</p>}
      {!accounts && !error && <p role="status" className="text-sm text-fp-text-secondary">Loading saved accounts…</p>}
      {!accounts && error && (
        <button type="button" className={buttonClass} onClick={() => {
          setError('')
          setLoadVersion((version) => version + 1)
        }}>Retry</button>
      )}
      {accounts?.length === 0 && (
        <Link href="/dashboard/settings?section=bank" className={`${buttonClass} inline-block`}>Add a bank account</Link>
      )}
      {accounts?.length > 0 && (
        <form onSubmit={(event) => { event.preventDefault(); setConfirming(true) }} className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <label htmlFor="invoice-bank-account" className="sr-only">Saved bank account</label>
          <select id="invoice-bank-account" className={fieldClass} value={accountId} disabled={busy}
            aria-describedby="invoice-bank-account-help" onChange={(event) => {
              setAccountId(event.target.value)
              setError('')
              setSaved('')
            }}>
            <option value="">None</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.label} · {account.bankName} · ••••{account.accountNumberLast4} · {account.currency}
              </option>
            ))}
          </select>
          <button type="submit" className={`${buttonClass} shrink-0`} disabled={busy || accountId === currentId}>
            {busy ? 'Saving…' : 'Save invoice account'}
          </button>
        </form>
      )}
      {confirming && (
        <PaymentPasswordDialog title="Confirm invoice bank account change"
          description="Clients will see a notice for seven days after this change."
          onConfirm={saveAccount} onClose={() => setConfirming(false)} />
      )}
      {saved && <p role="status" className="text-sm text-fp-success">{saved}</p>}
    </section>
  )
}
