export function getYearlySavingsPercent(monthlyAmount, yearlyAmount) {
  if (!Number.isFinite(monthlyAmount) || !Number.isFinite(yearlyAmount) || monthlyAmount <= 0 || yearlyAmount <= 0) return 0

  const twelveMonths = monthlyAmount * 12
  return Math.max(0, Math.floor((twelveMonths - yearlyAmount) * 100 / twelveMonths))
}
