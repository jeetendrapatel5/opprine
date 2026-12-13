'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useCallback } from 'react'

export function useProjectPanel(panelId) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const activePanel = searchParams.get('panel') ?? (searchParams.has('request') ? 'requests' : null)
  const isOpen = activePanel === panelId

  const setOpen = useCallback(
    (nextOpen) => {
      const params = new URLSearchParams(searchParams.toString())
      if (nextOpen) {
        params.set('panel', panelId)
        if (panelId !== 'requests') params.delete('request')
      } else if (isOpen) {
        params.delete('panel')
        if (panelId === 'requests') params.delete('request')
      }
      const query = params.toString()
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
    },
    [isOpen, panelId, pathname, router, searchParams],
  )

  return {
    isOpen,
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(!isOpen),
  }
}
