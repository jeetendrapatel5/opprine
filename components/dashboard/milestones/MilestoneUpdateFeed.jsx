import { File, Image as ImageIcon, FileBracesCorner, FileSpreadsheet, FileText, FolderArchive } from 'lucide-react'

function formatSize(bytes) {
  if (!bytes)              return ''
  if (bytes < 1024)        return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function fileEmoji(fileType) {
  const iconClassName = 'size-3.5 shrink-0 text-fp-text-secondary'
  if (!fileType) return <File aria-hidden="true" className={iconClassName} />
  if (fileType.startsWith('image/')) return <ImageIcon aria-hidden="true" className={iconClassName} />
  if (fileType === 'application/pdf') return <FileBracesCorner aria-hidden="true" className={iconClassName} />
  if (fileType.includes('spreadsheet') || fileType.includes('excel')) return <FileSpreadsheet aria-hidden="true" className={iconClassName} />
  if (fileType.includes('word') || fileType.includes('document')) return <FileText aria-hidden="true" className={iconClassName} />
  if (fileType.includes('zip') || fileType.includes('compressed')) return <FolderArchive aria-hidden="true" className={iconClassName} />
  return <File aria-hidden="true" className={iconClassName} />
}

function timeAgo(date) {
  const seconds = Math.floor((new Date() - new Date(date)) / 1000)
  if (seconds < 60)     return 'just now'
  if (seconds < 3600)   return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86400)  return `${Math.floor(seconds / 3600)}h ago`
  return `${Math.floor(seconds / 86400)}d ago`
}

function formatClock(date) {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function getInitials(name) {
  return (name ?? '').trim().split(/\s+/).slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join('').toUpperCase()
}

function dayLabel(date) {
  const today = new Date()
  if (date.toDateString() === today.toDateString()) return 'Today'
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

function Attachment({ item }) {
  return item.fileType?.startsWith('image/') ? (
    <a
      href={item.fileUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-block max-w-full rounded-md align-top focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fp-text-secondary"
    >
      <img
        src={item.fileUrl}
        alt={item.fileName}
        className="max-h-40 max-w-full cursor-zoom-in rounded-md border border-fp-border object-cover transition-opacity duration-200 hover:opacity-90 motion-reduce:transition-none"
      />
    </a>
  ) : (
    <a
      href={item.fileUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="
        inline-flex h-6 max-w-full items-center gap-2 rounded-md align-top
        border border-fp-border bg-transparent px-2 text-[11px] text-fp-text-secondary
        transition-colors duration-200 hover:bg-fp-raised
        focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fp-text-secondary
        motion-reduce:transition-none
      "
    >
      {fileEmoji(item.fileType)}
      <span className="min-w-0 max-w-[200px] truncate">{item.fileName}</span>
      {item.fileSize && (
        <span className="ml-auto shrink-0 tabular-nums text-fp-text-secondary">{formatSize(item.fileSize)}</span>
      )}
    </a>
  )
}

function DayDivider({ date }) {
  return (
    <div className="my-2 flex items-center gap-3 text-[10px] text-fp-text-tertiary">
      <span aria-hidden="true" className="flex-1 border-t border-fp-border/50" />
      {dayLabel(date)}
      <span aria-hidden="true" className="flex-1 border-t border-fp-border/50" />
    </div>
  )
}

export default function MilestoneUpdateFeed({
  updates   = [],
  messages  = [],
  freelancerName = 'Freelancer',
  clientName     = 'Client',
  currentUserId,
}) {
  // Tag each item with its type so we know which component to render
  const tagged = [
    ...updates.map(u  => ({ ...u,  _type: 'update'  })),
    ...messages.map(m => ({ ...m,  _type: 'message' })),
  ].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
  // Sort ascending — oldest first, newest at bottom (chat convention)

  if (tagged.length === 0) {
    return (
      <p className="py-1 text-xs text-fp-text-tertiary">
        No updates yet. Post one below to start the work log.
      </p>
    )
  }

  return (
    <ul>
      {tagged.map((item, index) => {
        const previous = tagged[index - 1]
        const date = new Date(item.createdAt)
        const previousDate = previous && new Date(previous.createdAt)
        const newDay = !previousDate || date.toDateString() !== previousDate.toDateString()
        const isClient = item._type === 'message'
        const authorId = item.author?.id
        const authorName = isClient ? clientName : (item.author?.name ?? freelancerName)
        const isOwn = !isClient && currentUserId && authorId === currentUserId
        const sameSender = previous?._type === item._type &&
          (isClient || (authorId && authorId === previous.author?.id))
        const grouped = !newDay && sameSender && date - previousDate <= 5 * 60 * 1000
        const showSender = !isOwn && !grouped
        const message = isClient ? item.content : item.note
        const hasAttachment = !isClient && item.fileUrl
        const clock = formatClock(date)
        const clockSpace = (
          <span aria-hidden="true" className="invisible inline-block min-w-11 shrink-0 whitespace-nowrap pl-3 text-[10px] leading-none">
            {clock}
          </span>
        )

        return (
          <li
            key={isClient ? `m-${item.id}` : `u-${item.id}`}
            className={newDay ? undefined : grouped ? 'mt-0.5' : 'mt-2'}
          >
            {newDay && <DayDivider date={date} />}
            <div className={`flex items-start gap-1.5 ${isOwn ? 'justify-end' : 'justify-start'}`}>
              {showSender && (
                <span
                  role="img"
                  aria-label={authorName}
                  className={`grid h-5 w-5 shrink-0 place-items-center border border-fp-border bg-fp-raised text-[9px] font-medium text-fp-text-secondary ${isClient ? 'rounded-md' : 'rounded-full'}`}
                >
                  {getInitials(authorName)}
                </span>
              )}
              {!isOwn && grouped && <span aria-hidden="true" className="w-5 shrink-0" />}
              <div className={`relative w-fit min-w-0 max-w-[75%] rounded-lg border px-2.5 pb-1 pt-1 text-[13px] leading-[18px] ${isOwn
                ? 'rounded-tr-sm border-fp-accent/3 bg-fp-accent-muted text-fp-text-primary'
                : isClient
                  ? 'rounded-tl-sm border-[color:color-mix(in_srgb,var(--color-fp-border),white_8%)] bg-[color:color-mix(in_srgb,var(--color-fp-raised),white_7%)] text-fp-text-primary'
                  : 'rounded-tl-sm border-fp-border bg-fp-raised text-fp-text-secondary'}`}>
                {isOwn && <span className="sr-only">You</span>}
                {!isOwn && grouped && <span className="sr-only">{authorName}</span>}
                {showSender && (
                  <div className="mb-0.5 flex items-center gap-1.5 text-[11px] font-medium leading-none text-fp-text-secondary">
                    <span className="min-w-0 truncate" title={authorName}>{authorName}</span>
                    {isClient && <span className="shrink-0 rounded border border-transparent px-1 text-[9px] text-fp-text-secondary">Client</span>}
                  </div>
                )}
                {(!hasAttachment || message) && (
                  <p className="whitespace-pre-wrap break-words">
                    {message}{!hasAttachment && clockSpace}
                  </p>
                )}
                {hasAttachment && (
                  <div className="mt-1 flex items-end">
                    <div className="min-w-0"><Attachment item={item} /></div>
                    {clockSpace}
                  </div>
                )}
                <span
                  className={`absolute bottom-1 right-2 whitespace-nowrap text-[10px] leading-none ${isOwn
                    ? 'text-fp-text-secondary/80'
                    : isClient ? 'text-fp-text-secondary' : 'text-fp-text-tertiary'}`}
                  title={`${date.toLocaleString()} (${timeAgo(item.createdAt)})`}
                >
                  {clock}
                </span>
              </div>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
