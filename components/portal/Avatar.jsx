'use client'

import { useState } from 'react'
import { safeHttpUrl } from '@/lib/file-kind'
import { cn } from '@/lib/utils'

const sizes = {
  20: 'size-5 text-[10px]',
  24: 'size-6 text-xs',
  28: 'size-7 text-xs',
  32: 'size-8 text-sm',
}
const base = 'inline-grid shrink-0 place-items-center rounded-full bg-fp-portal-raised font-semibold text-fp-portal-text-secondary'

export default function Avatar({ name, src, size = 28 }) {
  const url = safeHttpUrl(src)
  const [failedUrl, setFailedUrl] = useState(null)
  const initials = (name ?? '').trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join('').toUpperCase()

  return (
    <span aria-hidden="true" className={cn(base, 'overflow-hidden', sizes[size])}>
      {url && failedUrl !== url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" referrerPolicy="no-referrer" loading="lazy" onError={() => setFailedUrl(url)} className="size-full object-cover" />
      ) : (initials || '?')}
    </span>
  )
}

export function AvatarStack({ people, size = 24 }) {
  if (!people.length) return null
  return (
    <span aria-hidden="true" title={people.map((person) => person.name).join(', ')} className="inline-flex shrink-0 items-center -space-x-1">
      {people.slice(0, 3).map((person) => (
        <span key={person.id ?? person.name} className="inline-flex rounded-full ring-2 ring-fp-portal-surface">
          <Avatar name={person.name} src={person.avatarUrl} size={size} />
        </span>
      ))}
      {people.length > 3 && (
        <span className={cn(base, sizes[size], 'min-w-max px-1 tabular-nums ring-2 ring-fp-portal-surface')}>
          +{people.length - 3}
        </span>
      )}
    </span>
  )
}
