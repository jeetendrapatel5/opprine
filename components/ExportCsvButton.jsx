'use client'

import { Button } from '@/components/ui/button'

function toCsvValue(value) {
  const str = String(value ?? '')
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
}

export default function ExportCsvButton({ invoices }) {
  function handleExport() {
    const headers = ['Invoice', 'Client', 'Project', 'Amount', 'Currency', 'Status', 'Due Date', 'Created']
    const rows = invoices.map((inv) => [
      inv.number,
      inv.project?.client?.name ?? '',
      inv.project?.name ?? '',
      inv.amount,
      inv.currency,
      inv.status,
      inv.dueDate ? new Date(inv.dueDate).toISOString().slice(0, 10) : '',
      new Date(inv.createdAt).toISOString().slice(0, 10),
    ])
    const csv = [headers, ...rows].map((row) => row.map(toCsvValue).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `invoices-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <Button
      type="button"
      variant="outline"
      onClick={handleExport}
      disabled={invoices.length === 0}
      className="fp-dark-popover cursor-pointer border-fp-text-secondary/55 bg-fp-base text-fp-text-secondary shadow-none hover:bg-fp-surface hover:text-fp-text-primary"
    >
      Export CSV
    </Button>
  )
}
