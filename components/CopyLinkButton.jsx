'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'

export default function CopyLinkButton({ url }) {
  const [copied, setCopied] = useState(false)

  if (!url) {
    return <span className="text-fp-text-secondary text-xs">—</span>
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard API unavailable in this context — link is still on the invoice.
    }
  }

  return (
    <Button
      type="button"
      variant="link"
      size="xs"
      onClick={handleCopy}
      className="fp-dark-popover -mt-1 h-7 cursor-pointer px-0 text-fp-accent-hover underline"
    >
      <span aria-live="polite">{copied ? 'Copied' : 'Copy link'}</span>
    </Button>
  )
}
