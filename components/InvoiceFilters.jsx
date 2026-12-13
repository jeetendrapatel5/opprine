'use client'

import { useState, useEffect, useTransition } from 'react'
import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const TABS = [
  { value: 'all', label: 'All' },
  { value: 'reported', label: 'Payment reported' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'unpaid', label: 'Unpaid' },
  { value: 'paid', label: 'Paid' },
  { value: 'cancelled', label: 'Cancelled' },
]

export default function InvoiceFilters({ activeStatus, activeQuery, counts }) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [search, setSearch] = useState(activeQuery || '')
  const [, startTransition] = useTransition()

  // Debounced URL sync for the search field — status pills update immediately.
  useEffect(() => {
    const handle = setTimeout(() => {
      const next = new URLSearchParams(searchParams.toString())
      if (search) next.set('q', search)
      else next.delete('q')
      startTransition(() => router.replace(`${pathname}?${next.toString()}`, { scroll: false }))
    }, 300)
    return () => clearTimeout(handle)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search])

  function setStatus(value) {
    const next = new URLSearchParams(searchParams.toString())
    if (value === 'all') next.delete('status')
    else next.set('status', value)
    startTransition(() => router.replace(`${pathname}?${next.toString()}`, { scroll: false }))
  }

  return (
    <div className="flex flex-col items-start gap-2 @min-[52rem]:flex-row @min-[52rem]:items-center">
      <Input
        type="search"
        aria-label="Search invoices"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Search invoices…"
        className="fp-dark-popover h-9 w-full border-fp-text-secondary/55 bg-fp-surface px-3 text-fp-text-primary shadow-none placeholder:text-fp-text-secondary focus-visible:border-fp-accent focus-visible:ring-fp-accent/40 @sm:w-56 @min-[52rem]:shrink-0"
      />
      <div role="group" aria-label="Invoice status" className="flex flex-wrap items-center gap-1">
        {TABS.map((tab) => {
          const isActive = activeStatus === tab.value
          const count = counts?.[tab.value] ?? 0
          const needsAttention = count > 0 && (tab.value === 'reported' || tab.value === 'overdue')
          return (
            <Button
              key={tab.value}
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={isActive}
              onClick={() => setStatus(tab.value)}
              className="fp-dark-popover cursor-pointer gap-1 rounded-md border border-transparent px-2 text-fp-text-secondary hover:bg-fp-surface hover:text-fp-text-primary focus-visible:ring-fp-accent/50 aria-pressed:border-fp-accent/30 aria-pressed:bg-fp-accent-muted aria-pressed:text-fp-accent-hover"
            >
              <span className={needsAttention ? 'text-fp-warning' : undefined}>{tab.label}</span>
              <span className="tabular-nums">{count}</span>
            </Button>
          )
        })}
      </div>
    </div>
  )
}
