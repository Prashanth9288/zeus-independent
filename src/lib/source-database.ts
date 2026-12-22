/**
 * B-2.13, B-1.14, B-3.8: the database a whole-database script reads (the model-group proposal, the backup proof, the
 * backup job). Until the owner is present for a real-database step (AP-6) it may only be a database on this computer.
 * Any other host, the real Render database included, is refused unless the owner-only switch is given on the command
 * line; nothing in this repository passes it. Messages name settings, never the address or its password.
 */
import { LOCAL_DATABASE_HOSTS } from '@/lib/env'

/** Typed by a person at the terminal, with the owner present, for the real-database run only (AP-6). */
export const OWNER_PRESENT_SWITCH = '--real-database-owner-present'

export function sourceDatabaseProblems(value: string | undefined, argv: readonly string[]): string[] {
  if (!value) return ['DATABASE_URL is missing']
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return ['DATABASE_URL is not a readable database address']
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') return ['DATABASE_URL must start with postgres://']
  // The driver lets ?host=, ?port= or ?user= override the address and so move the run to another server.
  if ([...url.searchParams.keys()].some((name) => name !== 'sslmode')) return ['DATABASE_URL may set nothing but sslmode after ?']
  if (!LOCAL_DATABASE_HOSTS.includes(url.hostname) && !argv.includes(OWNER_PRESENT_SWITCH)) {
    return [
      `DATABASE_URL names a server on another computer: this runs there only with the owner present (AP-6), with ${OWNER_PRESENT_SWITCH}`,
    ]
  }
  return []
}
