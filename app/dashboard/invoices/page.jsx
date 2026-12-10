import { requirePaidDashboardWorkspace } from '@/lib/billing/protect'
import { getServerSession } from 'next-auth'
import { authOptions } from "@/lib/auth"
import { redirect } from 'next/navigation'
import prisma from '@/lib/prisma'
import InvoiceFilters from '@/components/InvoiceFilters'
import NewInvoiceModal from '@/components/NewInvoiceModal'
import CopyLinkButton from '@/components/CopyLinkButton'
import { invoiceShareUrl } from '@/lib/invoice-payment-links'
import { getInvoiceBankCurrency } from '@/lib/invoice-bank-transfer'
import { can } from '@/lib/project-permissions'
import { ownerPaymentReportSelect } from '@/lib/invoice-payment-reports'
import PaymentReportReview from '@/components/dashboard/invoices/PaymentReportReview'
import ExportCsvButton from '@/components/ExportCsvButton'
export const dynamic = 'force-dynamic'

function isOverdue(invoice, now) {
  return invoice.status === 'UNPAID' && invoice.dueDate && new Date(invoice.dueDate) < now
}

function isSameMonth(date, ref) {
  const d = new Date(date)
  return d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth()
}

function getDominantCurrency(invoices) {
  if (invoices.length === 0) return 'USD'
  const counts = {}
  for (const inv of invoices) counts[inv.currency] = (counts[inv.currency] || 0) + 1
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0]
}

function getMonthlyBuckets(invoices, now, monthsBack = 6) {
  const buckets = []
  for (let i = monthsBack - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    buckets.push({
      key: `${d.getFullYear()}-${d.getMonth()}`,
      label: d.toLocaleDateString('en-US', { month: 'short' }),
      total: 0,
    })
  }
  const byKey = new Map(buckets.map((b) => [b.key, b]))
  for (const inv of invoices) {
    if (inv.status !== 'PAID' || !inv.paidAt) continue
    const d = new Date(inv.paidAt)
    const bucket = byKey.get(`${d.getFullYear()}-${d.getMonth()}`)
    if (bucket) bucket.total += inv.amount
  }
  return buckets
}

function formatCurrency(amount, currency) {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(amount)
  } catch {
    return `${currency} ${Number(amount).toFixed(2)}`
  }
}

function formatDate(date) {
  return new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

const STATUSES = {
  PAID: { label: 'Paid', tone: 'text-fp-text-primary' },
  UNPAID: { label: 'Unpaid', tone: 'text-fp-text-secondary' },
  PAYMENT_REPORTED: { label: 'Payment reported', tone: 'text-fp-warning' },
  CANCELLED: { label: 'Cancelled', tone: 'text-fp-text-secondary' },
  OVERDUE: { label: 'Overdue', tone: 'text-fp-warning' },
}

const COLUMNS = [
  { label: 'Invoice', width: 'w-28 @3xl:w-[18%]' },
  { label: 'Client' },
  { label: 'Amount', width: 'w-22 @3xl:w-[13%]', align: 'text-right' },
  { label: 'Status', width: 'w-36 @3xl:w-[16%]' },
  { label: 'Due', width: 'w-16 @3xl:w-[9%]' },
  { label: 'Actions', width: 'w-22 @3xl:w-[10%]', align: 'text-right' },
]

const INVOICE_AMOUNT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const ROW_CELL = 'px-2 py-3 align-top @sm:px-3'
const FOCUS = 'focus-visible:outline-2 focus-visible:outline-fp-accent'

function Metric({ label, value, delta, warn }) {
  return (
    <div className="min-w-0 bg-fp-base px-3 py-2 @sm:px-4">
      <dt className="text-xs font-medium text-fp-text-secondary">{label}</dt>
      <dd className={`mt-1 font-mono text-base leading-5 font-medium tabular-nums wrap-anywhere @3xl:text-lg @3xl:leading-6 ${warn ? 'text-fp-warning' : 'text-fp-text-primary'}`}>
        <bdi>{value}</bdi>
      </dd>
      {typeof delta === 'number' && (
        <dd className="mt-1 text-xs tabular-nums text-fp-text-secondary">
          {delta > 0 ? '+' : ''}{delta.toFixed(0)}% vs last month
        </dd>
      )}
    </div>
  )
}

function RevenueTrend({ buckets, currency }) {
  const max = Math.max(...buckets.map((bucket) => bucket.total), 1)

  return (
    <figure className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-4 border-t border-fp-border px-3 py-2 @sm:px-4 @min-[54rem]:grid-cols-1 @min-[54rem]:gap-1 @min-[54rem]:border-t-0 @min-[54rem]:border-l">
      <figcaption className="text-xs font-medium text-fp-text-secondary">Last 6 months</figcaption>
      <ul aria-label="Monthly revenue" className="grid max-w-72 grid-cols-6 gap-1">
        {buckets.map((bucket, index) => {
          const isCurrent = index === buckets.length - 1
          const amount = formatCurrency(bucket.total, currency)
          return (
            <li key={bucket.key} title={`${bucket.label} · ${amount}`} className="min-w-0 text-center">
              <div aria-hidden="true" className="flex h-4 items-end justify-center border-b border-fp-text-secondary/30 @sm:h-6">
                <div
                  className={`w-3/5 max-w-6 rounded-t-sm ${isCurrent ? 'bg-fp-accent' : 'bg-fp-text-secondary/60'}`}
                  style={{ height: `${(bucket.total / max) * 100}%`, minHeight: bucket.total > 0 ? 2 : 0 }}
                />
              </div>
              <span className={`mt-1 block text-xs ${isCurrent ? 'font-medium text-fp-text-primary' : 'text-fp-text-secondary'}`}>
                {bucket.label}
              </span>
              <span className="sr-only"> {amount}</span>
            </li>
          )
        })}
      </ul>
    </figure>
  )
}

function InvoiceEmptyState({ hasInvoices, hasProjects }) {
  return (
    <div className="rounded-md border border-fp-border px-4 py-5">
      <p className="text-sm font-medium text-fp-text-primary">
        {hasInvoices ? 'No matching invoices' : 'No invoices yet'}
      </p>
      <p className="mt-1 text-sm text-fp-text-secondary">
        {hasInvoices
          ? 'Try a different search or status.'
          : hasProjects
            ? 'Use New invoice to bill a client.'
            : 'Create a project before adding an invoice.'}
      </p>
    </div>
  )
}

export default async function InvoicesPage({ searchParams }) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect('/signin')
  const { workspaceId, role } = await requirePaidDashboardWorkspace(session.user.id)
  const canReview = can(role, 'reviewInvoicePayments')

  const params = await searchParams
  const statusFilter = params?.status ?? 'all'
  const query = (params?.q ?? '').trim()

  const [invoices, projects, bankCurrency] = await Promise.all([
    prisma.invoice.findMany({
      where: {
        project: { workspaceId },
        OR: [{ project: { userId: session.user.id } }, ...(canReview ? [{ status: 'PAYMENT_REPORTED' }] : [])],
      },
      include: {
        project: {
          select: { id: true, name: true, client: { select: { name: true, email: true, magicToken: true } } },
        },
        milestone: { select: { id: true, title: true } },
        paymentReports: canReview && { where: { workspaceId, status: 'PENDING' }, take: 1, select: ownerPaymentReportSelect },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.project.findMany({
      where: { workspaceId, userId: session.user.id },
      select: {
        id: true,
        name: true,
        _count: { select: { invoices: true } },
        milestones: { select: { id: true, title: true }, orderBy: { order: 'asc' } },
      },
      orderBy: { name: 'asc' },
    }),
    can(role, 'createInvoices') ? getInvoiceBankCurrency(prisma, workspaceId) : null,
  ])

  const now = new Date()
  const overdueAll = invoices.filter((i) => isOverdue(i, now))
  const unpaidNotOverdueAll = invoices.filter((i) => i.status === 'UNPAID' && !isOverdue(i, now))

  // Totals and the chart use the most common invoice currency.
  const dominantCurrency = getDominantCurrency(invoices)
  const primaryInvoices = invoices.filter((i) => i.currency === dominantCurrency)
  const otherCurrencyCount = invoices.length - primaryInvoices.length
  const otherCurrencyNote =
    otherCurrencyCount > 0
      ? `Totals in ${dominantCurrency} · ${otherCurrencyCount} invoice${otherCurrencyCount > 1 ? 's' : ''} in other currencies`
      : null

  const totalRevenue = primaryInvoices
    .filter((i) => i.status === 'PAID')
    .reduce((sum, i) => sum + i.amount, 0)

  const outstanding = primaryInvoices
    .filter((i) => i.status === 'PAYMENT_REPORTED' || (i.status === 'UNPAID' && !isOverdue(i, now)))
    .reduce((sum, i) => sum + i.amount, 0)

  const overdueAmount = primaryInvoices
    .filter((i) => isOverdue(i, now))
    .reduce((sum, i) => sum + i.amount, 0)

  const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const thisMonthRevenue = primaryInvoices
    .filter((i) => i.status === 'PAID' && i.paidAt && isSameMonth(i.paidAt, now))
    .reduce((sum, i) => sum + i.amount, 0)
  const lastMonthRevenue = primaryInvoices
    .filter((i) => i.status === 'PAID' && i.paidAt && isSameMonth(i.paidAt, lastMonthDate))
    .reduce((sum, i) => sum + i.amount, 0)
  const momChange =
    lastMonthRevenue > 0
      ? ((thisMonthRevenue - lastMonthRevenue) / lastMonthRevenue) * 100
      : thisMonthRevenue > 0
        ? 100
        : null

  const monthlyBuckets = getMonthlyBuckets(primaryInvoices, now)

  const statusCounts = {
    all: invoices.length,
    paid: invoices.filter((i) => i.status === 'PAID').length,
    unpaid: unpaidNotOverdueAll.length,
    reported: invoices.filter((i) => i.status === 'PAYMENT_REPORTED').length,
    overdue: overdueAll.length,
    cancelled: invoices.filter((i) => i.status === 'CANCELLED').length,
  }

  let filteredInvoices = invoices
  if (statusFilter === 'paid') filteredInvoices = filteredInvoices.filter((i) => i.status === 'PAID')
  else if (statusFilter === 'unpaid')
    filteredInvoices = filteredInvoices.filter((i) => i.status === 'UNPAID' && !isOverdue(i, now))
  else if (statusFilter === 'overdue')
    filteredInvoices = filteredInvoices.filter((i) => isOverdue(i, now))
  else if (statusFilter === 'reported')
    filteredInvoices = filteredInvoices.filter((i) => i.status === 'PAYMENT_REPORTED')
  else if (statusFilter === 'cancelled')
    filteredInvoices = filteredInvoices.filter((i) => i.status === 'CANCELLED')

  if (query) {
    const q = query.toLowerCase()
    filteredInvoices = filteredInvoices.filter(
      (i) =>
        i.number?.toLowerCase().includes(q) ||
        i.bankTransferReference?.toLowerCase().includes(q) ||
        i.project?.name?.toLowerCase().includes(q) ||
        i.project?.client?.name?.toLowerCase().includes(q)
    )
  }

  return (
    <div className="@container w-full min-w-0">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-3 @sm:mb-4">
        <h1 className="text-2xl leading-8 font-semibold tracking-tight text-fp-text-primary">Invoices</h1>
        <div className="flex flex-wrap items-center gap-2">
          <ExportCsvButton invoices={filteredInvoices} />
          <NewInvoiceModal projects={projects} bankCurrency={bankCurrency} />
        </div>
      </header>

      <section aria-label="Revenue" className="mb-3 grid rounded-md border border-fp-border @sm:mb-5 @min-[54rem]:grid-cols-[minmax(0,1fr)_15rem]">
        <div className="min-w-0">
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-t-md bg-fp-border @min-[38rem]:grid-cols-4 @min-[54rem]:rounded-tr-none">
            <Metric label="Total revenue" value={formatCurrency(totalRevenue, dominantCurrency)} />
            <Metric label="This month" value={formatCurrency(thisMonthRevenue, dominantCurrency)} delta={momChange} />
            <Metric label="Outstanding" value={formatCurrency(outstanding, dominantCurrency)} />
            <Metric label="Overdue" value={formatCurrency(overdueAmount, dominantCurrency)} warn={overdueAmount > 0} />
          </dl>
          {otherCurrencyNote && (
            <p className="border-t border-fp-border px-3 py-1 text-xs text-fp-text-secondary @sm:px-4">
              {otherCurrencyNote}
            </p>
          )}
        </div>
        <RevenueTrend buckets={monthlyBuckets} currency={dominantCurrency} />
      </section>

      <div className="mb-3">
        <InvoiceFilters activeStatus={statusFilter} activeQuery={query} counts={statusCounts} />
      </div>

      {filteredInvoices.length === 0 ? (
        <InvoiceEmptyState hasInvoices={invoices.length > 0} hasProjects={projects.length > 0} />
      ) : (
        <>
          <p className="mb-2 text-xs text-fp-text-secondary @min-[40.125rem]:hidden">
            Scroll the table for status, due dates, and actions.
          </p>
          <div
            role="region"
            aria-label="Invoice list"
            tabIndex={0}
            className={`relative w-full overflow-x-auto rounded-md border border-fp-border [scrollbar-color:var(--color-fp-text-secondary)_var(--color-fp-surface)] [scrollbar-width:thin] focus-visible:outline-offset-2 ${FOCUS}`}
          >
            <table className="w-full min-w-[40rem] table-fixed text-sm">
              <caption className="sr-only">Invoices</caption>
              <colgroup>
                {COLUMNS.map(({ label, width }) => <col key={label} className={width} />)}
              </colgroup>
              <thead className="border-b border-fp-border bg-fp-surface">
                <tr>
                  {COLUMNS.map(({ label, align = 'text-left' }) => (
                    <th key={label} scope="col" className={`px-2 py-2 text-xs font-medium text-fp-text-secondary @sm:px-3 ${align}`}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-fp-border">
                {filteredInvoices.map((invoice) => {
                  const overdue = isOverdue(invoice, now)
                  const status = STATUSES[overdue ? 'OVERDUE' : invoice.status] ?? STATUSES.UNPAID
                  const report = invoice.status === 'PAYMENT_REPORTED' && invoice.paymentReports?.[0]
                  return (
                    <tr key={invoice.id} className="hover:bg-fp-surface/40 focus-within:bg-fp-surface/40">
                      <th scope="row" className={`${ROW_CELL} text-left font-normal`}>
                        <p className="font-mono font-medium tabular-nums wrap-anywhere text-fp-text-primary">
                          <bdi>{invoice.number}</bdi>
                        </p>
                        {invoice.bankTransferReference && (
                          <p className="mt-1 text-xs wrap-anywhere text-fp-text-secondary">
                            Reference <bdi className="tabular-nums">{invoice.bankTransferReference}</bdi>
                          </p>
                        )}
                        {invoice.milestone && (
                          <p className="mt-1 text-xs wrap-anywhere text-fp-text-secondary"><bdi>{invoice.milestone.title}</bdi></p>
                        )}
                      </th>
                      <td className={ROW_CELL}>
                        <p className="font-medium wrap-anywhere text-fp-text-primary">
                          <bdi>{invoice.project?.client?.name ?? '—'}</bdi>
                        </p>
                        <p className="mt-1 text-xs wrap-anywhere text-fp-text-secondary"><bdi>{invoice.project?.name}</bdi></p>
                      </td>
                      <td className={`${ROW_CELL} text-right font-mono tabular-nums wrap-anywhere text-fp-text-primary`}>
                        <bdi>{INVOICE_AMOUNT.format(invoice.amount)}</bdi>
                        <bdi className="mt-1 block text-xs text-fp-text-secondary">{invoice.currency}</bdi>
                      </td>
                      <td className={ROW_CELL}>
                        <span className={`font-medium ${status.tone}`}>{status.label}</span>
                        {report && (
                          <details key={report.id} className="mt-1">
                            <summary
                              aria-label={`Review payment for ${invoice.number}`}
                              className={`w-fit cursor-pointer rounded-sm py-1 text-xs font-medium text-fp-accent-hover underline underline-offset-4 ${FOCUS}`}
                            >
                              Review payment
                            </summary>
                            <PaymentReportReview invoiceId={invoice.id} workspaceId={workspaceId} report={report} />
                          </details>
                        )}
                      </td>
                      <td className={`${ROW_CELL} whitespace-nowrap tabular-nums ${overdue ? 'font-medium text-fp-warning' : 'text-fp-text-secondary'}`}>
                        {invoice.dueDate ? (
                          <time dateTime={new Date(invoice.dueDate).toISOString().slice(0, 10)}>{formatDate(invoice.dueDate)}</time>
                        ) : '—'}
                      </td>
                      <td className={`${ROW_CELL} text-right`}>
                        <CopyLinkButton url={invoice.stripePaymentLinkUrl ?? invoiceShareUrl(invoice.project.client?.magicToken, invoice.id)} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
