import { NextResponse } from 'next/server'
import { handleApiError } from '@/lib/http-errors'
import { ValidationError } from '@/lib/errors'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { submitPortalFileRequest } from '@/lib/client-requests'
import { UPLOAD_PART_BYTES } from '@/lib/client-request-upload'

export const maxDuration = 60

const TEN_MINUTES = 10 * 60 * 1000
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i

function readPart(searchParams) {
  if (!searchParams.has('uploadId')) return undefined
  const uploadId = searchParams.get('uploadId')
  const offset = Number(searchParams.get('offset'))
  const final = searchParams.get('final')
  if (!UUID.test(uploadId) || !searchParams.has('offset') || !Number.isSafeInteger(offset)
    || offset < 0 || offset % UPLOAD_PART_BYTES !== 0 || !['0', '1'].includes(final)) {
    throw new ValidationError('The upload parts are incomplete. Please try again.')
  }
  return { uploadId, offset, final: final === '1' }
}

export async function POST(request, { params }) {
  try {
    const { token, requestId } = await params
    const part = readPart(request.nextUrl.searchParams)
    const continuation = part && part.offset > 0
    const bucket = continuation ? 'portal-upload-part' : 'portal-upload'
    const ip = checkRateLimit(`${bucket}:ip:${getClientIp(request)}`, { limit: continuation ? 240 : 20, windowMs: TEN_MINUTES })
    const link = checkRateLimit(`${bucket}:link:${token}`, { limit: continuation ? 120 : 10, windowMs: TEN_MINUTES })
    if (!ip.allowed || !link.allowed) {
      return NextResponse.json(
        { error: 'Too many uploads. Please wait a few minutes and try again.' },
        { status: 429, headers: { 'Retry-After': '600' } }
      )
    }

    // Accept the original multipart format as well as browser requests split into parts.
    const updated = await submitPortalFileRequest({ token, requestId, uploadRequest: request, part })
    const headers = { 'Cache-Control': 'no-store' }
    return updated ? NextResponse.json(updated, { headers }) : new NextResponse(null, { status: 204, headers })
  } catch (error) {
    return handleApiError(error)
  }
}
