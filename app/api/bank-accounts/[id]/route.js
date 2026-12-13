import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { lockWorkspace } from '@/lib/payment-connections'
import { personalBankAccountScope } from '@/lib/personal-bank-accounts'
import { deliverPaymentSettingsAlerts } from '@/lib/payment-connection-api'
import { confirmPaymentOwnerPassword, PaymentOwnerConfirmationError } from '@/lib/payment-owner-confirmation'
import { encryptChangedBankWireFields, invoiceBankFieldsChanged, parseBankWireChanges, recordInvoiceBankChange } from '@/lib/payment-settings-safety'
import { decrypt, encrypt } from '@/lib/encryption'
import { NotFoundError, ValidationError } from '@/lib/errors'

const invoiceDetails = { workspaceId: true, isInvoiceAccount: true, bankName: true, accountHolderName: true, currency: true }

function bankError(operation, error) {
  if (error.code === 'P2025' || error instanceof NotFoundError) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (error instanceof ValidationError) return NextResponse.json({ error: error.message }, { status: 400 })
  if (error instanceof PaymentOwnerConfirmationError) {
    return NextResponse.json({ error: error.message }, { status: error.status, headers: error.status === 429 ? { 'Retry-After': '600' } : {} })
  }
  console.error(`[${operation} /api/bank-accounts/[id]]`, error.code ?? error.name)
  return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
}

export async function PATCH(request, { params }) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { id } = await params
    const userId = session.user.id
    const scope = await personalBankAccountScope(userId, prisma)
    const account = await prisma.bankAccount.findFirst({
      where: { id, ...scope },
      select: invoiceDetails,
    })
    if (!account) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const { label, bankName, accountHolderName, currency, country, isDefault, password, accountNumber, routingCode } = await request.json()
    const wire = parseBankWireChanges({ accountNumber, routingCode })
    const hasWireChanges = Object.keys(wire).length > 0
    const paymentFieldsProvided = bankName !== undefined || accountHolderName !== undefined || currency !== undefined || hasWireChanges
    const data = {
      ...(label !== undefined && { label: label.trim() }),
      ...(bankName !== undefined && { bankName: bankName.trim() }),
      ...(accountHolderName !== undefined && { accountHolderName: accountHolderName.trim() }),
      ...(currency !== undefined && { currency: currency.toUpperCase() }),
      ...(country !== undefined && { country }),
      ...(isDefault === true && { isDefault: true }),
    }
    const confirmed = account.isInvoiceAccount && paymentFieldsProvided
    if (confirmed) await confirmPaymentOwnerPassword(prisma, { workspaceId: account.workspaceId, userId }, password, process.env.NEXTAUTH_SECRET)
    const where = { id, userId, workspaceId: account.workspaceId }
    const { updated, changed } = await prisma.$transaction(async (tx) => {
      if (account.workspaceId) await lockWorkspace(tx, account.workspaceId)
      const current = await tx.bankAccount.findUnique({
        where, select: { ...invoiceDetails, accountNumberEnc: hasWireChanges, routingCodeEnc: hasWireChanges },
      })
      if (!current) throw new NotFoundError('Bank account not found.')
      if (current.isInvoiceAccount && paymentFieldsProvided && !confirmed) {
        throw new PaymentOwnerConfirmationError('Enter your current Opprine password.', 400)
      }
      const encrypted = encryptChangedBankWireFields(current, wire, { encrypt, decrypt })
      const changed = current.isInvoiceAccount && (invoiceBankFieldsChanged(current, data) || Object.keys(encrypted).length > 0)
      if (isDefault === true) {
        await tx.bankAccount.updateMany({
          where: { ...scope, id: { not: id }, isDefault: true },
          data: { isDefault: false },
        })
      }
      const updated = await tx.bankAccount.update({
        where, data: { ...data, ...encrypted },
        select: {
          id: true, label: true, bankName: true, accountHolderName: true,
          currency: true, country: true, isDefault: true, accountNumberLast4: true,
        },
      })
      if (changed) await recordInvoiceBankChange(tx, {
        workspaceId: account.workspaceId, actorUserId: userId, targetId: id, action: 'INVOICE_ACCOUNT_DETAILS_CHANGED',
      })
      return { updated, changed }
    })
    if (changed) deliverPaymentSettingsAlerts(account.workspaceId)
    return NextResponse.json(updated)
  } catch (error) {
    return bankError('PATCH', error)
  }
}

export async function DELETE(request, { params }) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { id } = await params
    const userId = session.user.id
    const scope = await personalBankAccountScope(userId, prisma)
    const account = await prisma.bankAccount.findFirst({
      where: { id, ...scope },
      select: { workspaceId: true, isInvoiceAccount: true },
    })
    if (!account) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    if (account.isInvoiceAccount) {
      const { password } = await request.json().catch(() => null) ?? {}
      await confirmPaymentOwnerPassword(prisma, { workspaceId: account.workspaceId, userId }, password, process.env.NEXTAUTH_SECRET)
    }
    const where = { id, userId, workspaceId: account.workspaceId }
    const cleared = await prisma.$transaction(async (tx) => {
      if (account.workspaceId) await lockWorkspace(tx, account.workspaceId)
      const current = await tx.bankAccount.findUnique({ where, select: { isInvoiceAccount: true } })
      if (!current) throw new NotFoundError('Bank account not found.')
      if (current.isInvoiceAccount && !account.isInvoiceAccount) {
        throw new PaymentOwnerConfirmationError('Enter your current Opprine password.', 400)
      }
      const removed = await tx.bankAccount.delete({
        where,
        select: { isDefault: true },
      })
      if (removed.isDefault) {
        const remaining = await tx.bankAccount.findFirst({
          where: scope,
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        })
        if (remaining) {
          await tx.bankAccount.updateMany({
            where: { id: remaining.id, ...scope },
            data: { isDefault: true },
          })
        }
      }
      if (current.isInvoiceAccount) await recordInvoiceBankChange(tx, {
        workspaceId: account.workspaceId, actorUserId: userId, targetId: id, action: 'INVOICE_ACCOUNT_CLEARED',
      })
      return current.isInvoiceAccount
    })
    if (cleared) deliverPaymentSettingsAlerts(account.workspaceId)
    return NextResponse.json({ success: true })
  } catch (error) {
    return bankError('DELETE', error)
  }
}
