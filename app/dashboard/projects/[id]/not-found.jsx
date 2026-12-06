import Link from 'next/link'

export default function ProjectNotFound() {
  return (
    <section className="mx-auto max-w-xl rounded-xl border border-fp-border bg-fp-surface p-6">
      <h1 className="text-base font-semibold text-fp-text-primary">Project not found</h1>
      <p className="mt-2 text-sm text-fp-text-secondary">This project is no longer available.</p>
      <Link href="/dashboard/projects" className="mt-4 inline-flex cursor-pointer text-sm font-medium text-fp-accent hover:underline focus-visible:outline-2 focus-visible:outline-fp-accent">
        Back to projects
      </Link>
    </section>
  )
}
