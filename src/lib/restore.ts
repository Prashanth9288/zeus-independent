/**
 * The only arguments pg_restore is ever given. It restores into the one address that has just passed
 * the test-database check (approveReset, Task 6), never creates, drops or cleans a database, and runs
 * nothing itself. Messages never repeat the address.
 */
import { assertResetAllowed } from '@/lib/test-database'

export function restoreArgs(url: string, file: string): string[] {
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
  return ['--no-owner', '--no-privileges', '--exit-on-error', '-d', url, file]
}
