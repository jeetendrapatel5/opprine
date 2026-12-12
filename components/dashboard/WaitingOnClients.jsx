'use client'

import { ChevronDown } from 'lucide-react'
import { Collapsible } from 'radix-ui'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

export default function WaitingOnClients({ countLabel, children }) {
  return (
    <Collapsible.Root className="overflow-hidden rounded-md border border-fp-text-tertiary/25 font-[family-name:var(--font-geist-sans)]">
      <h2>
        <Collapsible.Trigger asChild>
          <Button
            variant="ghost"
            className="group/waiting h-auto min-h-10 w-full cursor-pointer justify-between gap-3 rounded-none px-4 py-2 text-left font-medium whitespace-normal text-slate-400 transition-colors hover:bg-fp-surface hover:text-fp-text-primary focus-visible:ring-2 focus-visible:ring-fp-accent focus-visible:ring-inset active:bg-fp-raised motion-reduce:transition-none"
          >
            <span>Waiting on clients</span>
            <span className="flex shrink-0 items-center gap-3">
              <Badge variant="secondary" className="rounded-md bg-transparent text-fp-text-secondary tabular-nums">
                {countLabel}
              </Badge>
              <ChevronDown
                className="size-4 text-fp-text-secondary group-data-[state=open]/waiting:rotate-180"
                aria-hidden="true"
              />
            </span>
          </Button>
        </Collapsible.Trigger>
      </h2>
      <Collapsible.Content>{children}</Collapsible.Content>
    </Collapsible.Root>
  )
}
