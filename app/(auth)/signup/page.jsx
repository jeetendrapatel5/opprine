// app/signup/page.jsx
//
// Server component. It exists so the page can export metadata, which a
// 'use client' file cannot. The form itself lives in ./SignupForm.jsx.

import SignupForm from './SignupForm'
import { buildPageMetadata } from '@/lib/seo/metadata'

export const metadata = buildPageMetadata({
  title: 'Create your account',
  description:
    'Create your Opprine account to deliver client projects with shared progress, feedback and approvals. Choose a workspace plan after signing in.',
  path: '/signup',
})

export default async function SignupPage({ searchParams }) {
  const { inviteToken, email } = await searchParams
  return <SignupForm
    inviteToken={typeof inviteToken === 'string' ? inviteToken : undefined}
    invitedEmail={typeof email === 'string' ? email : undefined}
  />
}