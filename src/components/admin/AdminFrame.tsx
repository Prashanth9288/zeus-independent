import Link from 'next/link'
import type { AdminViewServerProps } from 'payload'
import type { ReactNode } from 'react'

import type { ScreenAccess } from '@/access/require-screen'

import { PayloadShell } from './PayloadShell'

type Props = {
  /** What Payload gave the screen. */
  screen: AdminViewServerProps
  /** The answer of requireScreen. The screen asks it itself, before it reads any data. */
  access: ScreenAccess
  /** The same words as meta.title in src/admin-screens-b.ts. */
  title: string
  maxWidth?: string
  signInPath?: string
  children: ReactNode
}

/**
 * B-1.3 follow-up: what every custom admin screen has around it: the sidebar, the title, and the same answer for
 * someone who may not see it. A signed-out visitor gets no sidebar, only the way to sign in.
 */
export function AdminFrame({ screen, access, title, maxWidth = '72rem', signInPath = '/admin/login', children }: Props) {
  const page = (
    <main style={{ padding: 'calc(var(--base) * 2) var(--gutter-h, calc(var(--base) * 2))', maxWidth }}>
      <h1>{title}</h1>
      {access === 'allowed' ? children : <p>You do not have access to this screen.</p>}
      {access === 'signed-out' ? (
        <p>
          <Link href={signInPath}>Sign in</Link>
        </p>
      ) : null}
    </main>
  )
  if (access === 'signed-out') return page
  return (
    <PayloadShell screen={screen} title={title}>
      {page}
    </PayloadShell>
  )
}
