export const DASHBOARD_PATH = '/dashboard'
export const PRICING_PATH = '/dashboard/settings/billing'
export const BILLING_SUCCESS_PATH = `${PRICING_PATH}/success`
export const SIGN_IN_CONTINUE_PATH = '/auth/continue'

export function isBillingSettingsPath(path) {
  return path === '/dashboard/settings' || path.startsWith('/dashboard/settings/')
}

export function inviteContinuation(value) {
  return typeof value === 'string' && /^\/invite\/[a-zA-Z0-9_-]+$/.test(value) ? value : null
}

export function clientRequestContinuation(value) {
  if (typeof value !== 'string' || value.length > 512
    || !/^\/dashboard\/projects\/[a-zA-Z0-9_-]{1,128}\?/.test(value)) return null

  const url = new URL(value, 'https://opprine.invalid')
  const requestId = url.searchParams.get('request')
  if (!requestId || !/^[a-zA-Z0-9_-]{1,128}$/.test(requestId)) return null
  return `${url.pathname}?panel=requests&request=${requestId}`
}
