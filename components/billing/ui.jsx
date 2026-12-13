const BUTTON_BASE =
  'inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-lg px-4 py-2 text-center text-sm font-medium ' +
  'transition-[background-color,border-color,color,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ' +
  'active:scale-[0.98] motion-reduce:active:scale-100 ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fp-accent ' +
  'disabled:pointer-events-none disabled:opacity-50'

export const buttonStyles = {
  // The one action we want people to notice. Accent fill + dark text uses
  // the same accent/base pairing as the app's other primary buttons.
  primary: `${BUTTON_BASE} bg-fp-accent text-fp-base hover:bg-fp-accent-hover`,
  // Everything else: a quiet outline.
  secondary: `${BUTTON_BASE} border border-fp-text-primary/15 text-fp-text-primary hover:border-fp-text-primary/25 hover:bg-fp-text-primary/5`,
}

// A status dot carries the colour so the sentence next to it can stay in a
// normal, readable text colour. Used for: current plan, subscription
// status, errors and warnings.
const DOT_TONES = {
  success: 'bg-fp-success',
  warning: 'bg-fp-warning',
  danger: 'bg-fp-danger',
  neutral: 'bg-fp-text-secondary',
}

export function StatusDot({ tone = 'neutral', className = '' }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block size-1.5 shrink-0 rounded-full ${DOT_TONES[tone]} ${className}`}
    />
  )
}

// Only used while something is genuinely loading (opening checkout,
// confirming a payment). Turned off for people who ask for reduced motion.
export function Spinner({ className = '' }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      fill="none"
      className={`size-4 shrink-0 animate-spin motion-reduce:animate-none ${className}`}
    >
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1.5" />
      <path d="M14 8a6 6 0 0 0-6-6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

export function CheckIcon({ className = '' }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className={`size-4 shrink-0 ${className}`}>
      <path
        d="M3.5 8.5l3 3 6-7"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
export function BillingOverview({ planName, projectUsage }) {
  const { used, limit } = projectUsage
  const showMeter = Number.isFinite(limit) && limit > 0

  return (
    <section aria-labelledby="workspace-plan-title" className="mt-8 rounded-2xl border border-fp-text-primary/10 bg-fp-surface px-4 py-4 sm:px-6">
      <div className="grid gap-3 sm:grid-cols-2 sm:items-center sm:gap-8">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="workspace-plan-title" className="text-sm font-medium text-fp-text-secondary">Workspace plan</h2>
          <p className="text-sm font-semibold text-fp-text-primary">{planName}</p>
        </div>
        {showMeter && (
          <div>
            <div className="flex flex-wrap justify-between gap-2 text-sm text-fp-text-secondary">
              <span>Projects used</span>
              <span className="tabular-nums text-fp-text-primary">{used} of {limit}</span>
            </div>
            <div
              role="progressbar"
              aria-label="Projects used"
              aria-valuemin={0}
              aria-valuemax={limit}
              aria-valuenow={Math.min(used, limit)}
              aria-valuetext={`${used} of ${limit} projects used`}
              className="mt-2 h-1 overflow-hidden rounded-full bg-fp-text-primary/10"
            >
              <div
                className={`h-full rounded-full ${used >= limit ? 'bg-fp-warning' : 'bg-fp-accent'}`}
                style={{ width: `${Math.min(used / limit, 1) * 100}%` }}
              />
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
