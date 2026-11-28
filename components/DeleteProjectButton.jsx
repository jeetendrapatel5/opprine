'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Trash2 } from 'lucide-react'

const buttonClass = 'inline-flex h-10 cursor-pointer items-center justify-center rounded-md text-xs font-medium transition-colors duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fp-accent motion-reduce:transition-none'

export default function DeleteProjectButton({ projectId, projectName }) {
  const [uiState, setUiState] = useState('idle')
  const [error, setError] = useState('')
  const hasOpenedConfirmation = useRef(false)
  const focusTarget = useRef(null)
  const router = useRouter()

  useEffect(() => {
    if (hasOpenedConfirmation.current) focusTarget.current?.focus()
  }, [uiState])

  async function handleDelete() {
    setUiState('loading')
    setError('')

    try {
      const response = await fetch(`/api/projects/${projectId}`, {
        method: 'DELETE',
      })

      if (!response.ok) {
        const data = await response.json()
        throw new Error(data.error || 'Failed to delete project')
      }

      router.refresh()
    } catch (err) {
      setError(err.message)
      setUiState('confirm')
    }
  }

  function handleTrashClick() {
    hasOpenedConfirmation.current = true
    setUiState('confirm')
  }

  function handleCancel() {
    setUiState('idle')
    setError('')
  }

  if (uiState === 'idle') {
    return (
      <button
        ref={focusTarget}
        type="button"
        onClick={handleTrashClick}
        title={`Delete "${projectName}"`}
        aria-label={`Delete project ${projectName}`}
        className={`${buttonClass} w-10 text-fp-text-secondary hover:bg-fp-danger/10 hover:text-fp-danger active:bg-fp-danger/20`}
      >
        <Trash2 className="size-4" strokeWidth={1.5} aria-hidden="true" />
      </button>
    )
  }

  if (uiState === 'loading') {
    return (
      <p role="status" className="flex h-10 items-center px-2 text-xs text-fp-text-secondary">
        Deleting…
      </p>
    )
  }

  return (
    <div className="flex flex-col items-end">
      <div className="flex items-center gap-1">
        <button
          ref={focusTarget}
          type="button"
          onClick={handleCancel}
          className={`${buttonClass} px-2 text-fp-text-secondary hover:bg-fp-raised hover:text-fp-text-primary active:bg-fp-base`}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleDelete}
          className={`${buttonClass} px-2 text-fp-danger hover:bg-fp-danger/10 active:bg-fp-danger/20`}
        >
          Delete
        </button>
      </div>

      {error && (
        <p role="alert" className="max-w-40 wrap-anywhere pb-2 text-right text-xs text-fp-danger">
          {error}
        </p>
      )}
    </div>
  )
}
