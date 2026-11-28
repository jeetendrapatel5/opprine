// lib/http-errors.js
//
// The Next.js-specific half of error handling — turns our plain error
// classes (lib/errors.js) into actual HTTP responses. This file is only
// ever imported from API routes (which run inside Next.js), never from
// standalone scripts — that's the whole reason it's split out from
// lib/errors.js, which any plain `node script.mjs` needs to be able to
// import safely.
//
// Usage in a route:
//   } catch (error) {
//     return handleApiError(error)
//   }

export function handleApiError(error) {
  if (error.name === 'PaymentRequiredError') {
    return Response.json({ error: error.message, code: 'SUBSCRIPTION_REQUIRED' }, { status: 402 })
  }
  if (error.name === 'NotFoundError') {
    return Response.json({ error: error.message }, { status: 404 })
  }
  if (error.name === 'ForbiddenError') {
    return Response.json({ error: error.message }, { status: 403 })
  }
  if (error.name === 'LimitExceededError') {
    return Response.json({ error: error.message }, { status: 403 })
  }
  if (error.name === 'ValidationError') {
    return Response.json({ error: error.message }, { status: 400 })
  }
  if (error.name === 'ConflictError') {
    return Response.json({ error: error.message }, { status: 409 })
  }
  // Anything else is a real bug — log the full error for you, but never
  // leak internals (stack traces, SQL, etc.) to the client.
  console.error('Unexpected API error:', error)
  return Response.json({ error: 'Something went wrong' }, { status: 500 })
}