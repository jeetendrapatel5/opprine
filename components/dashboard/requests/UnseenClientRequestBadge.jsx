'use client'

import { useUnseenClientRequestCount } from '@/hooks/useClientRequests'
import { plural } from './request-format'

export default function UnseenClientRequestBadge({ projectId }) {
  const count = useUnseenClientRequestCount(projectId)
  if (!count) return null

  return (
    <span className="shrink-0 rounded bg-fp-accent-muted px-1.5 py-0.5 text-right text-xs font-semibold tabular-nums text-fp-accent">
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{plural(count, 'unseen answer')}</span>
    </span>
  )
}
