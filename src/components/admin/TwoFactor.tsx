import Link from 'next/link'
import type { AdminViewServerProps } from 'payload'

import { requireScreen } from '@/access/require-screen'
import { can } from '@/access/roles'

import { OwnerResetForm, SignInForm, TwoFactorSetup } from './TwoFactorForms'

// B-2.5 (decision D4): the two-factor screens, registered in src/admin-screens-b.ts.
//  - /admin/two-factor: a person sets up or switches off two-factor login for their own account; the owner can also
//    reset someone who lost their phone. Signed-in people only.
//  - /admin/sign-in: the sign-in page with a code field, for when the owner has switched two-factor on
//    (ZI_TWO_FACTOR=on); Payload's own login page has no code field. Signed-out visitors see the form.

const page = { padding: 'calc(var(--base) * 2) var(--gutter-h, calc(var(--base) * 2))', maxWidth: '48rem' } as const

export async function TwoFactor({ initPageResult }: AdminViewServerProps) {
  const user = initPageResult.req.user
  const access = requireScreen(user, 'admin:login')
  if (access !== 'allowed' || !user) {
    return (
      <main style={page}>
        <h1>Two-factor login</h1>
        <p>You do not have access to this screen.</p>
        {access === 'signed-out' ? (
          <p>
            <Link href="/admin/sign-in">Sign in</Link>
          </p>
        ) : null}
      </main>
    )
  }
  const record = await initPageResult.req.payload.findByID({ collection: 'users', id: user.id, depth: 0 })
  return (
    <main style={page}>
      <h1>Two-factor login</h1>
      <p>
        With two-factor login, signing in needs the 6-digit code from an authenticator app on your phone as well as your
        password.
      </p>
      <TwoFactorSetup enabled={record.twoFactorEnabled === true} />
      {can(user.role, 'users:manage') ? <OwnerResetForm /> : null}
    </main>
  )
}

export function TwoFactorSignIn({ initPageResult }: AdminViewServerProps) {
  const access = requireScreen(initPageResult.req.user, 'admin:login')
  return (
    <main style={page}>
      <h1>Sign in</h1>
      {access === 'signed-out' ? (
        <SignInForm />
      ) : (
        <p>
          You are already signed in. <Link href="/admin">Go to the admin</Link>
        </p>
      )}
    </main>
  )
}

export default TwoFactor
