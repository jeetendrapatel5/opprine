// app/dashboard/settings/page.jsx

import { getServerSession } from 'next-auth'
import { authOptions } from "@/lib/auth"
import { redirect } from 'next/navigation'
import prisma from '@/lib/prisma'
import { ForbiddenError } from '@/lib/errors'
import { getWorkspaceForUser, requireRole } from '@/lib/workspace'
import { personalBankAccountScope } from '@/lib/personal-bank-accounts'
import SettingsShell from '@/components/settings/SettingsShell'

export default async function SettingsPage({ searchParams }) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    redirect('/signin')
  }

  const { section } = await searchParams
  const activeSection = Array.isArray(section) ? section[0] : section
  if (activeSection === 'payments') {
    const membership = await getWorkspaceForUser(session.user.id)
    let paymentsWorkspace = null
    if (membership) {
      try {
        requireRole(membership.role, ['OWNER'])
        paymentsWorkspace = { id: membership.workspaceId, name: membership.workspace.name }
      } catch (error) {
        if (!(error instanceof ForbiddenError)) throw error
      }
    }
    return <SettingsShell section={activeSection} paymentsWorkspace={paymentsWorkspace} />
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      name: true,
      email: true,
      bio: true,
      avatarUrl: true,
      portfolioUrl: true,
      username: true,
      profileTagline: true,
      profileEnabled: true,
    },
  })

  const bankAccounts = await prisma.bankAccount.findMany({
    where: await personalBankAccountScope(session.user.id, prisma),
    select: {
      id: true,
      label: true,
      bankName: true,
      accountHolderName: true,
      currency: true,
      country: true,
      isDefault: true,
      isInvoiceAccount: true,
      accountNumberLast4: true,
      createdAt: true,
    },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
  })

  return <SettingsShell section={activeSection} user={user} bankAccounts={bankAccounts} />
}
