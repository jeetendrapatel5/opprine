import { Link2Off } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

export default function PortalNotFound() {
  return (
    <main className="fp-portal-theme min-h-dvh bg-fp-portal-bg px-6 py-8 lg:px-8">
      <div className="mx-auto max-w-[1120px] space-y-6">
        <h1 className="text-xl font-semibold tracking-tight">Client portal</h1>
        <Alert>
          <Link2Off strokeWidth={1.5} />
          <AlertTitle className="tracking-normal">Link not found</AlertTitle>
          <AlertDescription><p>This link may have expired. Check your inbox for a newer link or ask your developer for one.</p></AlertDescription>
        </Alert>
      </div>
    </main>
  )
}
