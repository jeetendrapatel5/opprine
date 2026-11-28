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
