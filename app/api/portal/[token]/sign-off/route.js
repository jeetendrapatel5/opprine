import { z } from 'zod'
import prisma from '@/lib/prisma'
import { parseInput, readJsonBody } from '@/lib/client-request-validation'
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors'
import { handleApiError } from '@/lib/http-errors'
import { portalRateLimit } from '@/lib/portal-rate-limit'
import { signOffProject } from '@/lib/project-sign-off'

const requestBody = z.strictObject({
  clientRating: z.number().int().min(1).max(5),
  testimonial: z.string().trim().max(2000)
    .refine((text) => !text.includes(String.fromCharCode(0)), 'Enter valid testimonial text.')
    .nullish().transform((text) => text || null),
})

export async function POST(request, { params }) {
  try {
    const { token } = await params
    const limited = portalRateLimit(request, token, { scope: 'project-sign-off', perIp: 20, perLink: 10 })
    if (limited) return limited

    const feedback = parseInput(requestBody, await readJsonBody(request))
    const result = await signOffProject({ token, ...feedback }, prisma)
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (error instanceof ConflictError || error instanceof ForbiddenError ||
        error instanceof NotFoundError || error instanceof ValidationError) {
      return handleApiError(error)
    }
    console.error('[portal-sign-off] Unexpected error:', error?.code ?? error?.name)
    return Response.json({ error: 'Could not complete sign-off. Try again.' }, { status: 500 })
  }
}
