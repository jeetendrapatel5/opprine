'use client'

import { TriangleAlert } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { portalButton } from '@/components/portal/overview-styles'

export default function PortalError({ retry, reset }) {
  return (
    <main className="fp-portal-theme min-h-dvh bg-fp-portal-bg px-6 py-8 lg:px-8">
      <div className="mx-auto max-w-[1120px] space-y-6">
        <h1 className="text-xl font-semibold tracking-tight">Overview</h1>
        <Alert>
          <TriangleAlert strokeWidth={1.5} />
          <AlertTitle className="tracking-normal">Couldn&apos;t load your project</AlertTitle>
          <AlertDescription>
            <p>Try again to reload the portal.</p>
            <Button type="button" variant="outline" size="lg" onClick={retry ?? reset} className={portalButton}>Try again</Button>
          </AlertDescription>
        </Alert>
      </div>
    </main>
  )
}
