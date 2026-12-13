'use client'

import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowRight, ChevronRight, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { portalButton, portalFocus } from './overview-styles'

type Props = {
  title: string
  summary: ReactNode
  badge?: ReactNode
  highlighted?: boolean
  href?: string
  children?: ReactNode
}

export default function OverviewDetail({ title, summary, badge, highlighted = false, href, children }: Props) {
  const [open, setOpen] = useState(false)
  const followingLink = useRef(false)
  const row = 'flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left sm:px-5'
  const interactive = cn(
    row,
    'cursor-pointer rounded-md transition-colors duration-150 focus-visible:relative focus-visible:z-10 focus-visible:-outline-offset-2',
    highlighted ? 'bg-fp-portal-accent-strong/5 hover:bg-fp-portal-accent-strong/10' : 'hover:bg-fp-portal-ink',
    portalFocus,
  )
  const Icon = href ? ArrowRight : ChevronRight
  const label = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{title}</span>
        {summary && <span className="mt-0.5 block text-xs text-fp-portal-text-muted wrap-anywhere">{summary}</span>}
      </span>
      {badge}
      {(href || children) && <Icon size={16} strokeWidth={1.5} aria-hidden="true" className="shrink-0 text-fp-portal-text-muted" />}
    </>
  )

  if (href) return <a href={href} className={interactive}>{label}</a>
  if (!children) return <div className={row}>{label}</div>

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (next) followingLink.current = false
      setOpen(next)
    }}>
      <DialogTrigger className={interactive}>{label}</DialogTrigger>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-lg border-fp-portal-border bg-fp-portal-surface text-fp-portal-text-primary tabular-nums shadow-none sm:max-w-lg data-[state=closed]:animate-none data-[state=open]:animate-none"
        overlayClassName="bg-fp-portal-text-primary/40 backdrop-blur-none data-[state=closed]:animate-none data-[state=open]:animate-none"
        onCloseAutoFocus={(event) => {
          if (followingLink.current) event.preventDefault()
        }}
        onClick={(event) => {
          if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          if (!(event.target instanceof Element) || !event.target.closest('a[href^="#"]')) return
          followingLink.current = true
          setOpen(false)
        }}
      >
        <div className="flex items-center justify-between gap-3 border-b border-fp-portal-border px-5 py-2">
          <DialogTitle className="text-sm font-medium text-fp-portal-text-primary">{title}</DialogTitle>
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="icon-lg" aria-label="Close" className={cn(portalButton, '-mr-2 text-fp-portal-text-muted')}>
              <X strokeWidth={1.5} />
            </Button>
          </DialogClose>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain">{children}</div>
      </DialogContent>
    </Dialog>
  )
}
