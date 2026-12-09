'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { ClipboardList, FolderOpen, LayoutDashboard, ListChecks, Menu, Receipt, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { milestoneIdFromHash } from '@/lib/portal-milestones'
import { portalRecordLink } from '@/lib/portal-record-links'
import { cn } from '@/lib/utils'
import { portalButton, portalFocus } from './overview-styles'

export const ICONS = {
  overview: LayoutDashboard,
  timeline: ListChecks,
  requests: ClipboardList,
  files: FolderOpen,
  invoices: Receipt,
}

const PortalViewContext = createContext({ view: 'overview', setView: () => {} })

export function usePortalView() {
  return useContext(PortalViewContext)
}

function PortalSidebarBrand({ onClick }) {
  return (
    <a
      href="#overview"
      onClick={onClick}
      aria-label="Opprine overview"
      className={cn('flex h-14 w-fit shrink-0 cursor-pointer items-center gap-1 rounded-md px-4 text-sm font-semibold tracking-tight hover:underline hover:underline-offset-2', portalFocus)}
    >
      <span
        aria-hidden="true"
        className="size-8 shrink-0 bg-fp-portal-text-primary"
        style={{ mask: 'url(/logo/opprine-secondary-logo.png) center / 25px 25px no-repeat' }}
      />
      <span>Opprine</span>
    </a>
  )
}

export default function PortalShell({ navItems, views, identity, project, holdBanner, overviewAction }) {
  const ids = useMemo(() => navItems.map((item) => item.id), [navItems])
  const [view, setViewState] = useState(ids[0])
  const [recordAnchor, setRecordAnchor] = useState(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const headingRef = useRef(null)
  const mounted = useRef(false)
  const focusAfterMenu = useRef(false)

  useEffect(() => {
    const fromHash = (event) => {
      const hash = window.location.hash
      const record = portalRecordLink(hash)
      // Keep the selected record in Next.js history when its data refreshes.
      if (record && event?.type === 'hashchange') window.history.replaceState(null, '', hash)
      const id = record?.view ?? (milestoneIdFromHash(hash) ? 'timeline' : hash === '#review-panel' ? 'overview' : hash.slice(1))
      setRecordAnchor(record?.anchor ?? null)
      setViewState((previous) => hash === '#main' ? previous : ids.includes(id) ? id : ids[0])
    }
    fromHash()
    window.addEventListener('hashchange', fromHash)
    window.addEventListener('popstate', fromHash)
    return () => {
      window.removeEventListener('hashchange', fromHash)
      window.removeEventListener('popstate', fromHash)
    }
  }, [ids])

  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true
      return
    }
    if (portalRecordLink(window.location.hash) || milestoneIdFromHash(window.location.hash) || window.location.hash === '#review-panel') return
    window.scrollTo(0, 0)
    if (!focusAfterMenu.current) headingRef.current?.focus({ preventScroll: true })
  }, [view])

  useEffect(() => {
    if (!recordAnchor) return
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(recordAnchor)
      if (target) {
        const details = target.closest('details')
        if (details) details.open = true
        target.focus({ preventScroll: true })
        target.scrollIntoView({ block: 'start' })
      } else {
        window.scrollTo(0, 0)
        headingRef.current?.focus({ preventScroll: true })
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [recordAnchor])

  const setView = useCallback((id) => {
    if (!ids.includes(id)) return
    if (window.location.hash !== '#' + id) window.history.pushState(null, '', '#' + id)
    setRecordAnchor(null)
    setViewState(id)
  }, [ids])

  const current = navItems.find((item) => item.id === view) ?? navItems[0]

  function navigate(event, id, fromMenu = false) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    if (fromMenu) {
      focusAfterMenu.current = true
      setMenuOpen(false)
    }
    setView(id)
  }

  function navigation(fromMenu = false) {
    return (
      <nav aria-label="Portal" className="min-h-0 flex-1 overflow-y-auto p-3">
        <ul className="space-y-1">
          {navItems.map((item) => {
            const Icon = ICONS[item.id]
            const active = view === item.id
            return (
              <li key={item.id}>
                <a
                  href={'#' + item.id}
                  onClick={(event) => navigate(event, item.id, fromMenu)}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex h-10 cursor-pointer items-center gap-3 rounded-md px-3 text-sm transition-colors duration-150 lg:h-9',
                    portalFocus,
                    active ? 'bg-fp-portal-raised font-medium text-fp-portal-text-primary' : 'text-fp-portal-text-muted hover:bg-fp-portal-raised hover:text-fp-portal-text-primary',
                  )}
                >
                  <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span className="flex-1">{item.label}</span>
                  {item.badge > 0 && (
                    <Badge variant="secondary" className="min-w-5 rounded-md px-1 tabular-nums">
                      {item.badge}<span className="sr-only"> need attention</span>
                    </Badge>
                  )}
                </a>
              </li>
            )
          })}
        </ul>
      </nav>
    )
  }

  const deliveryCredit = (
    <p className="border-t border-fp-portal-border px-5 py-4 text-xs text-fp-portal-text-muted wrap-anywhere">
      Delivered by {identity.freelancerName}
    </p>
  )

  return (
    <PortalViewContext.Provider value={{ view, setView }}>
      <div className="fp-portal-theme min-h-dvh bg-fp-portal-bg text-fp-portal-text-primary lg:flex">
        <a
          href="#main"
          className={cn('sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-md focus:bg-fp-portal-surface focus:px-4 focus:py-2 focus:text-sm', portalFocus)}
        >
          Skip to content
        </a>
        <aside className="hidden bg-fp-portal-ink lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-60 lg:shrink-0 lg:flex-col lg:border-r lg:border-fp-portal-border">
          <PortalSidebarBrand onClick={(event) => navigate(event, 'overview')} />
          <div className="shrink-0 px-6 pt-1 pb-2">
            <p className="text-sm font-semibold wrap-anywhere">{project.name}</p>
            <p className="mt-1 text-xs text-fp-portal-text-muted">Client portal</p>
          </div>
          {navigation()}
          {deliveryCredit}
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex min-h-14 items-center gap-3 border-b border-fp-portal-border bg-fp-portal-surface px-6 lg:hidden">
            <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
              <SheetTrigger asChild>
                <Button type="button" variant="ghost" size="icon-lg" className={cn('-ml-2 text-fp-portal-text-muted', portalButton)} aria-label="Open portal navigation">
                  <Menu strokeWidth={1.5} />
                </Button>
              </SheetTrigger>
              <SheetContent
                side="left"
                showCloseButton={false}
                className="w-60 gap-0 border-fp-portal-border bg-fp-portal-ink text-fp-portal-text-primary shadow-none transition-none data-[state=closed]:animate-none data-[state=open]:animate-none"
                onCloseAutoFocus={(event) => {
                  if (!focusAfterMenu.current) return
                  event.preventDefault()
                  focusAfterMenu.current = false
                  headingRef.current?.focus({ preventScroll: true })
                }}
              >
                <div className="relative shrink-0">
                  <PortalSidebarBrand onClick={(event) => navigate(event, 'overview', true)} />
                  <SheetClose asChild>
                    <Button type="button" variant="ghost" size="icon-lg" className={cn('absolute top-2 right-2', portalButton)} aria-label="Close navigation">
                      <X strokeWidth={1.5} />
                    </Button>
                  </SheetClose>
                </div>
                <div className="shrink-0 px-6 pt-1 pb-2">
                  <SheetTitle className="text-sm wrap-anywhere">{project.name}</SheetTitle>
                  <SheetDescription className="mt-1 text-xs">Client portal</SheetDescription>
                </div>
                {navigation(true)}
                {deliveryCredit}
              </SheetContent>
            </Sheet>
            <p className="min-w-0 text-sm font-semibold wrap-anywhere">{project.name}</p>
          </header>

          <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1120px] flex-1 scroll-mt-16 px-6 py-8 outline-none lg:px-8">
            <div className="mb-6 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
              <div className="min-w-0">
                <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold tracking-tight outline-none">
                  {current.title}
                </h1>
                <p className="mt-1 text-sm text-fp-portal-text-muted wrap-anywhere">{current.description}</p>
              </div>
              {view === 'overview' && overviewAction}
            </div>
            {holdBanner}
            {navItems.map((item) => (
              <section key={item.id} id={'screen-' + item.id} aria-label={item.title} hidden={view !== item.id}>
                {views[item.id]}
              </section>
            ))}
          </main>
          <footer className="px-6 pb-8 text-center text-xs text-fp-portal-text-muted">
            This private link was created for {identity.clientName}. Please don&apos;t share it.
          </footer>
        </div>
      </div>
    </PortalViewContext.Provider>
  )
}
