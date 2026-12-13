import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { overviewGrid, portalPanel, statusCell, statusGrid } from '@/components/portal/overview-styles'

function Block({ className }) {
  return <Skeleton className={cn('animate-none bg-fp-portal-raised', className)} />
}

function Panel({ rows }) {
  return (
    <div className={portalPanel}>
      <div className="flex h-13 items-center border-b border-fp-portal-border px-5"><Block className="h-4 w-28" /></div>
      <div className="divide-y divide-fp-portal-border">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="flex h-13 items-center justify-between gap-4 px-5">
            <Block className="h-4 w-32" /><Block className="h-3 w-14" />
          </div>
        ))}
      </div>
    </div>
  )
}

export default function PortalLoading() {
  return (
    <div role="status" aria-busy="true" className="fp-portal-theme min-h-dvh bg-fp-portal-bg lg:flex">
      <span className="sr-only">Loading your project</span>
      <div className="hidden w-60 shrink-0 border-r border-fp-portal-border bg-fp-portal-ink lg:block" aria-hidden="true">
        <div className="space-y-2 px-5 py-5"><Block className="h-4 w-36" /><Block className="h-3 w-20" /></div>
        <div className="space-y-1 p-3">
          {Array.from({ length: 5 }, (_, index) => <Block key={index} className="h-9 w-full" />)}
        </div>
      </div>
      <div className="min-w-0 flex-1" aria-hidden="true">
        <div className="flex h-14 items-center gap-3 border-b border-fp-portal-border px-6 lg:hidden">
          <Block className="size-8" /><Block className="h-4 w-36" />
        </div>
        <div className="mx-auto w-full max-w-[1120px] space-y-6 px-6 py-8 lg:px-8">
          <div className="flex h-13 items-start justify-between gap-4">
            <div className="space-y-2"><Block className="h-6 w-28" /><Block className="h-4 w-36" /></div>
            <Block className="h-10 w-26" />
          </div>
          <div className={portalPanel}>
            <div className={statusGrid}>
              {Array.from({ length: 4 }, (_, index) => (
                <div key={index} className={cn(statusCell, 'border-fp-portal-border')}>
                  <Block className="mb-2 h-4 w-18" />
                  <Block className={index === 0 ? 'h-10 w-17' : 'h-6 w-26 max-w-full'} />
                  <Block className="mt-1 h-4 w-24 max-w-full" />
                </div>
              ))}
            </div>
            <div className="border-t border-fp-portal-border px-5 py-4"><Block className="my-1 h-1.5 w-full rounded-sm" /></div>
            <div className="border-t border-fp-portal-border px-5 py-3"><Block className="h-4 w-48" /></div>
          </div>
          <div className={overviewGrid}>
            <div className="contents lg:col-start-2 lg:row-start-1 lg:grid lg:gap-6">
              <Panel rows={1} />
              <div className="order-2 grid gap-6"><Panel rows={2} /><Panel rows={1} /><Panel rows={2} /></div>
            </div>
            <div className="order-1 lg:col-start-1 lg:row-start-1"><Panel rows={5} /></div>
          </div>
        </div>
      </div>
    </div>
  )
}
