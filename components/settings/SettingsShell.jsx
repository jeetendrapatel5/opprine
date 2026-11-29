import ProfileSection from './ProfileSection'
import BankDetailsSection from './BankDetailsSection'
import PaymentsSection from './PaymentsSection'

const SECTIONS = {
  profile: {
    label: 'Profile',
    description: 'Shape the identity that appears in your client portal and public profile.',
  },
  bank: {
    label: 'Bank Details',
    description: 'Review the payout accounts connected to your workspace.',
  },
  payments: {
    label: 'Payments',
    description: 'Manage online checkout and bank transfer for client invoices.',
  },
}

export default function SettingsShell({ section, user, bankAccounts, paymentsWorkspace }) {
  const activeSection = Object.hasOwn(SECTIONS, section) ? section : 'profile'
  const { label, description } = SECTIONS[activeSection]

  return (
    <div className="min-h-screen bg-fp-base">
      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
        <header className="mb-6 sm:mb-8 ">
          <div className="mt-4 max-w-3xl space-y-2">
            <h1 className="font-display text-3xl font-medium tracking-tight text-fp-text-primary sm:text-4xl">
              {label}
            </h1>
            <p className="max-w-2xl text-sm leading-6 text-fp-text-secondary sm:text-base">
              {description}
            </p>
          </div>
        </header>

        <div className="space-y-6">
          {activeSection === 'profile' && <ProfileSection user={user} />}

          {activeSection === 'bank' && <BankDetailsSection bankAccounts={bankAccounts} />}
          {activeSection === 'payments' && (
            paymentsWorkspace
              ? <PaymentsSection key={paymentsWorkspace.id} workspace={paymentsWorkspace} />
              : <p className="text-sm text-fp-text-secondary">Only a workspace owner can manage payment settings.</p>
          )}
        </div>
      </div>
    </div>
  )
}
