import { withActiveSubscription } from '@/lib/billing/protect'
import { getProjectRequestDownload } from '@/lib/client-requests'
import { attachmentDisposition, cloudinaryUploadUrl, openRequestAttachment, requestZipName } from '@/lib/client-request-download'
import { streamClientRequestZip } from '@/lib/client-request-zip'
import { NotFoundError } from '@/lib/errors'

export const runtime = 'nodejs'

export const GET = withActiveSubscription(async (request, { params }, { session, membership }) => {
  const { id: projectId, requestId } = await params
  const { title, files } = await getProjectRequestDownload({
    userId: session.user.id, workspaceId: membership.workspaceId, projectId, requestId,
  })
  const position = request.nextUrl.searchParams.get('position')
  const single = position !== null
  const selected = single
    ? [files[/^(0|[1-9]\d*)$/.test(position) ? Number(position) : -1]]
    : files.filter((file) => file.fileName || file.fileUrl)
  if (!selected.length || selected.some((file) => !cloudinaryUploadUrl(file?.fileUrl))) {
    throw new NotFoundError('This attachment is unavailable.')
  }

  const open = (file) => openRequestAttachment(file, request.signal)
  const body = single ? await open(selected[0]) : streamClientRequestZip(selected, open)
  return new Response(body, {
    headers: {
      'Cache-Control': 'private, no-store',
      'Content-Type': single ? 'application/octet-stream' : 'application/zip',
      'Content-Disposition': attachmentDisposition(single ? selected[0].fileName : requestZipName(title)),
      'X-Content-Type-Options': 'nosniff',
    },
  })
}, { project: true })
