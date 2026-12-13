'use client'

import { useEffect, useState } from 'react'
import { Plus, Wallet } from 'lucide-react'
import InvoiceBankAccount from './InvoiceBankAccount'
import PaymentPasswordDialog from './PaymentPasswordDialog'

const ENDPOINT = '/api/payment-connections'
const PROVIDERS = { RAZORPAY: 'Razorpay', PAYPAL: 'PayPal' }
const STATUSES = { ACTIVE: 'Connected', INVALID: 'Invalid', DISCONNECTED: 'Disconnected' }
const FIELD_CLASS = 'w-full rounded-lg border border-fp-border bg-fp-base px-3 py-2 text-sm text-fp-text-primary focus-visible:outline-2 focus-visible:outline-fp-accent'
const BUTTON_CLASS = 'cursor-pointer rounded-lg px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fp-accent disabled:cursor-not-allowed disabled:opacity-60'
const PRIMARY_CLASS = `${BUTTON_CLASS} bg-fp-accent-muted text-fp-accent hover:bg-fp-accent/15`
const SECONDARY_CLASS = `${BUTTON_CLASS} text-fp-text-secondary hover:bg-fp-surface-hover hover:text-fp-text-primary`
const BADGE_CLASS = 'rounded-full px-2 py-0.5 text-xs font-medium'
const DATE_FORMAT = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

async function requestConnections(workspaceId, { id, method = 'GET', body, signal, webhook = false } = {}) {
  const path = id ? `${ENDPOINT}/${encodeURIComponent(id)}${webhook ? '/webhook' : ''}` : ENDPOINT
  const response = await fetch(path, {
    method,
    headers: {
      'x-active-workspace-id': workspaceId,
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal,
    cache: 'no-store',
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || data === null) {
    throw new Error(data?.error ?? 'Payments could not be updated. Try again shortly.')
  }
  return data
}

export default function PaymentsSection({ workspace }) {
  const [connections, setConnections] = useState(null)
  const [showAddForm, setShowAddForm] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [confirmation, setConfirmation] = useState(null)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [loadVersion, setLoadVersion] = useState(0)
  const [webhookSetup, setWebhookSetup] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    requestConnections(workspace.id, { signal: controller.signal })
      .then((items) => {
        if (controller.signal.aborted) return
        setConnections(items)
        setLoadError('')
      })
      .catch((error) => {
        if (!controller.signal.aborted) setLoadError(error.message)
      })
    return () => controller.abort()
  }, [workspace.id, loadVersion])

  async function runAction(options, successMessage) {
    setBusy(true)
    setStatus('')
    let result
    try {
      result = await requestConnections(workspace.id, options)
    } catch (error) {
      setBusy(false)
      throw error
    }

    if (options.method === 'POST' && !options.webhook) setShowAddForm(false)
    setStatus(successMessage)
    try {
      setConnections(await requestConnections(workspace.id))
      setLoadError('')
    } catch (error) {
      setConnections(null)
      setLoadError(error.message)
    } finally {
      setBusy(false)
    }
    return result
  }

  function handleDisconnect(connection) {
    setConfirmation({
      title: 'Confirm disconnection',
      description: connection.webhookConfiguredAt ? 'Remove the webhook from the provider dashboard after disconnecting.' : null,
      options: { id: connection.id, method: 'DELETE' },
      message: 'Payment connection disconnected.',
      finish: () => { if (webhookSetup?.id === connection.id) setWebhookSetup(null) },
    })
  }

  function handleWebhookSetup(connection) {
    setConfirmation({
      title: 'Confirm webhook setup',
      options: { id: connection.id, method: 'POST', webhook: true },
      message: connection.provider === 'PAYPAL' ? 'PayPal webhook registered.' : 'Razorpay webhook secret generated.',
      finish: (result) => { if (result.secret) setWebhookSetup({ ...result, id: connection.id, label: connection.label }) },
    })
  }

  async function confirmAction(password, secret) {
    const { options, message, finish, needsSecret } = confirmation
    const result = await runAction({
      ...options, body: { ...options.body, password, ...(needsSecret && { secret }) },
    }, message)
    finish?.(result)
    setConfirmation(null)
  }

  return (
    <section aria-label="Payment settings" className="space-y-4">
      <InvoiceBankAccount workspaceId={workspace.id} fieldClass={FIELD_CLASS} buttonClass={PRIMARY_CLASS} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 break-words text-sm text-fp-text-secondary">
          Connections for <span className="font-medium text-fp-text-primary">{workspace.name}</span>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {connections?.length > 0 && (
            <button type="button" disabled={busy} className={SECONDARY_CLASS}
              onClick={() => setLoadVersion((version) => version + 1)}>
              Refresh statuses
            </button>
          )}
          {!showAddForm && connections && (
            <button type="button" disabled={busy} onClick={() => setShowAddForm(true)}
              className={`${PRIMARY_CLASS} inline-flex items-center gap-2`}>
              <Plus size={16} aria-hidden="true" /> Add connection
            </button>
          )}
        </div>
      </div>

      {status && <p role="status" className="text-sm text-fp-success">{status}</p>}
      {connections?.some((connection) => connection.status === 'INVALID') && (
        <div role="status" className="space-y-1 rounded-xl border border-fp-border bg-fp-surface p-4 text-sm">
          <p className="font-semibold text-fp-warning">A payment connection needs attention</p>
          <p className="text-fp-text-secondary">Reconnect it to restore online checkout. Check any already-started payments in your provider dashboard.</p>
        </div>
      )}
      {webhookSetup && <RazorpayWebhookSetup setup={webhookSetup} onClose={() => setWebhookSetup(null)} />}

      {showAddForm && (
        <AddConnectionForm
          busy={busy}
          onSubmit={(body) => setConfirmation({
            title: 'Confirm new payment connection', options: { method: 'POST', body }, message: 'Payment connection added.',
          })}
          onCancel={() => setShowAddForm(false)}
        />
      )}

      {loadError && (
        <div className="rounded-xl border border-fp-border bg-fp-surface p-4">
          <p role="alert" className="text-sm text-fp-danger">{loadError}</p>
          <button type="button" className={SECONDARY_CLASS} onClick={() => {
            setLoadError('')
            setLoadVersion((version) => version + 1)
          }}>
            Retry
          </button>
        </div>
      )}
      {!connections && !loadError && (
        <p role="status" className="rounded-xl border border-fp-border bg-fp-surface p-4 text-sm text-fp-text-secondary">
          Loading payment connections…
        </p>
      )}
      {connections?.length === 0 && !showAddForm && (
        <div className="rounded-xl border border-dashed border-fp-border p-8 text-center">
          <Wallet size={24} aria-hidden="true" className="mx-auto mb-2 text-fp-text-secondary" />
          <p className="text-sm text-fp-text-secondary">No payment connections yet.</p>
        </div>
      )}
      {connections?.length > 0 && (
        <ul className="space-y-3">
          {connections.map((connection) => (
            <li key={connection.id}
              className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-fp-border bg-fp-surface p-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="break-all text-sm font-medium text-fp-text-primary">{connection.label}</h2>
                  <span className={`${BADGE_CLASS} bg-fp-surface-hover text-fp-text-secondary`}>
                    {connection.mode === 'LIVE' ? 'Live' : 'Test'}
                  </span>
                  {connection.isDefault && (
                    <span className={`${BADGE_CLASS} bg-fp-accent-muted text-fp-accent`}>Default</span>
                  )}
                </div>
                <p className="mt-1 text-sm text-fp-text-secondary">
                  {PROVIDERS[connection.provider]} · {STATUSES[connection.status]}
                </p>
                <p className="mt-2 font-mono text-sm text-fp-text-primary">{connection.maskedKey}</p>
                <dl className="mt-3 space-y-1 text-xs text-fp-text-secondary">
                  <div className="flex flex-wrap gap-x-2">
                    <dt className="font-medium text-fp-text-primary">Last payment received</dt>
                    <dd>{connection.lastPaymentAt ? DATE_FORMAT.format(new Date(connection.lastPaymentAt)) : 'No payments recorded yet'}</dd>
                  </div>
                  {connection.status === 'ACTIVE' && (
                    <div className="flex flex-wrap gap-x-2">
                      <dt className="font-medium text-fp-text-primary">Webhook status</dt>
                      <dd>{webhookStatus(connection)}</dd>
                    </div>
                  )}
                </dl>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {connection.status === 'ACTIVE' && !connection.webhookConfiguredAt && (
                  <button type="button" disabled={busy || Boolean(webhookSetup)} className={SECONDARY_CLASS}
                    aria-label={`Set up webhook for ${connection.label}`} onClick={() => handleWebhookSetup(connection)}>
                    Set up webhook
                  </button>
                )}
                {connection.status === 'ACTIVE' && !connection.isDefault && (
                  <button type="button" disabled={busy} className={SECONDARY_CLASS}
                    aria-label={`Set ${connection.label} as default`}
                    onClick={() => setConfirmation({
                      title: 'Confirm default payment connection',
                      options: { id: connection.id, method: 'PATCH', body: { isDefault: true } },
                      message: 'Default payment connection updated.',
                    })}>
                    Set as default
                  </button>
                )}
                {connection.status === 'INVALID' && (
                  <button type="button" disabled={busy} className={PRIMARY_CLASS}
                    aria-label={`Reconnect ${connection.label}`} onClick={() => setConfirmation({
                      title: 'Reconnect payment provider', needsSecret: true,
                      options: { id: connection.id, method: 'POST' }, message: 'Payment connection restored.',
                    })}>
                    Reconnect
                  </button>
                )}
                {connection.status !== 'DISCONNECTED' && (
                  <button type="button" disabled={busy} className={`${BUTTON_CLASS} text-fp-danger hover:bg-fp-danger/10`}
                    aria-label={`Disconnect ${connection.label}`} onClick={() => handleDisconnect(connection)}>
                    Disconnect
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {confirmation && (
        <PaymentPasswordDialog title={confirmation.title} description={confirmation.description} needsSecret={confirmation.needsSecret}
          onConfirm={confirmAction} onClose={() => setConfirmation(null)} />
      )}
    </section>
  )
}

function webhookStatus(connection) {
  if (connection.lastWebhookAt) return `Last verified delivery ${DATE_FORMAT.format(new Date(connection.lastWebhookAt))}`
  if (!connection.webhookConfiguredAt) return 'Setup needed'
  return connection.provider === 'RAZORPAY' ? 'Secret generated. Awaiting first delivery' : 'Registered. Awaiting first delivery'
}

function RazorpayWebhookSetup({ setup, onClose }) {
  const [copyStatus, setCopyStatus] = useState('')
  async function copy(value, label) {
    try {
      await navigator.clipboard.writeText(value)
      setCopyStatus(`${label} copied.`)
    } catch {
      setCopyStatus(`Select and copy the ${label.toLowerCase()} manually.`)
    }
  }

  return (
    <section aria-label="Finish Razorpay webhook setup" className="space-y-4 rounded-xl border border-fp-border bg-fp-surface p-4 sm:p-5">
      <div className="space-y-1">
        <h2 className="text-base font-semibold text-fp-text-primary">Finish setup for {setup.label}</h2>
        <p className="text-sm text-fp-text-secondary">
          In the matching mode in your Razorpay dashboard, add a webhook using this URL and secret. Select the <code>payment.captured</code> event.
        </p>
        <p className="text-sm font-medium text-fp-text-primary">Copy the secret before closing this panel. It appears only here.</p>
      </div>
      <dl className="space-y-3">
        {[[setup.url, 'Webhook URL'], [setup.secret, 'Signing secret']].map(([value, label]) => (
          <div key={label} className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
            <div className="min-w-0 space-y-1">
              <dt className="text-sm font-medium text-fp-text-secondary">{label}</dt>
              <dd className="select-all break-all rounded-lg border border-fp-border bg-fp-base px-3 py-2 font-mono text-xs text-fp-text-primary">{value}</dd>
            </div>
            <button type="button" className={SECONDARY_CLASS} aria-label={`Copy ${label.toLowerCase()}`}
              onClick={() => copy(value, label)}>Copy</button>
          </div>
        ))}
      </dl>
      {copyStatus && <p role="status" className="text-sm text-fp-text-secondary">{copyStatus}</p>}
      <button type="button" className={PRIMARY_CLASS} onClick={onClose}>Close setup</button>
    </section>
  )
}

function AddConnectionForm({ busy, onSubmit, onCancel }) {
  const [provider, setProvider] = useState('RAZORPAY')
  const isRazorpay = provider === 'RAZORPAY'

  function handleSubmit(event) {
    event.preventDefault()
    onSubmit(Object.fromEntries(new FormData(event.currentTarget)))
  }

  return (
    <form method="post" onSubmit={handleSubmit} autoComplete="off"
      className="rounded-xl border border-fp-border bg-fp-surface p-4 sm:p-5">
      <fieldset disabled={busy} className="space-y-4">
        <legend className="mb-4 text-base font-semibold text-fp-text-primary">Add connection</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1.5 text-sm font-medium text-fp-text-secondary">
            <span className="block">Provider</span>
            <select name="provider" className={FIELD_CLASS} value={provider}
              onChange={(event) => setProvider(event.target.value)}>
              <option value="RAZORPAY">Razorpay</option>
              <option value="PAYPAL">PayPal</option>
            </select>
          </label>
          <label className="space-y-1.5 text-sm font-medium text-fp-text-secondary">
            <span className="block">Mode</span>
            <select name="mode" className={FIELD_CLASS} defaultValue="TEST">
              <option value="TEST">{isRazorpay ? 'Test' : 'Test (sandbox)'}</option>
              <option value="LIVE">Live</option>
            </select>
          </label>
          <label className="space-y-1.5 text-sm font-medium text-fp-text-secondary sm:col-span-2">
            <span className="block">Label</span>
            <input name="label" required maxLength={80} className={FIELD_CLASS} />
          </label>
          <label className="space-y-1.5 text-sm font-medium text-fp-text-secondary">
            <span className="block">{isRazorpay ? 'Key ID' : 'Client ID'}</span>
            <input key={provider} name="publicKey" required maxLength={255} autoCapitalize="none"
              spellCheck={false} className={FIELD_CLASS} />
          </label>
          <label className="space-y-1.5 text-sm font-medium text-fp-text-secondary">
            <span className="block">{isRazorpay ? 'Key secret' : 'Client secret'}</span>
            <input key={provider} name="secret" type="password" required maxLength={1024}
              autoComplete="off" className={FIELD_CLASS} />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className={PRIMARY_CLASS}>{busy ? 'Verifying…' : 'Verify and connect'}</button>
          <button type="button" className={SECONDARY_CLASS} onClick={onCancel}>Cancel</button>
        </div>
      </fieldset>
    </form>
  )
}
