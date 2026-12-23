/**
 * The only arguments pg_restore is ever given. It restores into the one address that has just passed
 * the test-database check (approveReset, Task 6), never creates, drops or cleans a database, and runs
 * nothing itself. Messages never repeat the address. The password never goes on the command line, where
 * other accounts on the computer can read it in the process list: pg_restore gets the address without it,
 * and the password only in PGPASSWORD in its own environment (--no-password: it never waits for one).
 */
import { assertResetAllowed } from '@/lib/test-database'

/** The address without its password, and the password apart, so a client tool never gets it on its command line. */
export function splitPassword(url: string): { address: string; password: string } {
  const parsed = new URL(url)
  const password = decodeURIComponent(parsed.password)
  parsed.password = ''
  return { address: parsed.toString(), password }
}

/** What pg_restore is started with: its arguments, and the one value its environment adds. */
export type RestoreCall = { args: string[]; env: { PGPASSWORD: string } }

export function restoreArgs(url: string, file: string): RestoreCall {
  try {
    // Reuses the Task 6 gate: it passes only for an address that approveReset has recorded.
    assertResetAllowed({ DATABASE_URL: url, ZI_DB_PUSH: 'true' }, [])
  } catch {
    throw new Error('Refusing to restore: only the test database may be restored into, after pnpm test has checked it.')
  }
  if (file.trim() === '') {
    throw new Error('Refusing to restore: name the backup file (an empty name makes pg_restore read standard input).')
  }
  if (file.startsWith('-')) {
    throw new Error('Refusing to restore: the backup file name must not start with -, which pg_restore reads as an option.')
  }
  const { address, password } = splitPassword(url)
  return {
    args: ['--no-owner', '--no-privileges', '--exit-on-error', '--no-password', `--dbname=${address}`, file],
    env: { PGPASSWORD: password },
  }
}
