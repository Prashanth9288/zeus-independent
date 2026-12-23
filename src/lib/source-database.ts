/**
 * B-2.13, B-1.14, B-3.8: the database a whole-database script reads (the model-group proposal, the backup proof, the
 * backup job). Until the owner is present for a real-database step (AP-6) it may only be a database on this computer.
 * Any other host, the real Render database included, is refused unless the owner-only switch is given on the command
 * line; nothing in this repository passes it. The address must first pass the app's own address rules
 * (databaseAddressProblem in src/lib/env.ts): no stray %, only one plain sslmode, and require or verify-full for any
 * server on another computer, so the real password never travels unencrypted. Messages name settings, never the
 * address or its password.
 *
 * Note for the AP-6 run: a localhost port forwarded to another server (an SSH tunnel) looks local here; never set one up.
 */
import { databaseAddressProblem, LOCAL_DATABASE_HOSTS } from '@/lib/env'

/** Typed by a person at the terminal, with the owner present, for the real-database run only (AP-6). */
export const OWNER_PRESENT_SWITCH = '--real-database-owner-present'

/** True for a host on this computer. */
export function isLocalDatabase(value: string): boolean {
  try {
    return LOCAL_DATABASE_HOSTS.includes(new URL(value).hostname)
  } catch {
    return false
  }
}

export function sourceDatabaseProblems(value: string | undefined, argv: readonly string[]): string[] {
  if (!value) return ['DATABASE_URL is missing']
  const problem = databaseAddressProblem(value)
  if (problem) return [problem]
  // databaseAddressProblem allows only one plain sslmode after ?, so no ?options= can turn a read-only session off.
  if (!isLocalDatabase(value) && !argv.includes(OWNER_PRESENT_SWITCH)) {
    return [
      `DATABASE_URL names a server on another computer: this runs there only with the owner present (AP-6), with ${OWNER_PRESENT_SWITCH}`,
    ]
  }
  return []
}
