import { z } from 'zod'
import { parseInput, readJsonBody } from '@/lib/client-request-validation'
import { handleApiError } from '@/lib/http-errors'
import { portalRateLimit } from '@/lib/portal-rate-limit'
import { submitProjectHoldRequest } from '@/lib/project-hold-requests'

const requestBody = z.strictObject({ reason: z.string() })

export async function POST(request, { params }) {
  try {
    const { token } = await params
    const limited = portalRateLimit(request, token, { scope: 'hold-request', perIp: 20, perLink: 10 })
    if (limited) return limited

    const { reason } = parseInput(requestBody, await readJsonBody(request))
    const result = await submitProjectHoldRequest({ token, reason })
    return Response.json(result, { status: 201, headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return handleApiError(error)
  }
}
