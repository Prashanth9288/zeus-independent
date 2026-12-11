/** The settings the app cannot start without. Error messages name them, never their values. */
export function readEnv(source: Record<string, string | undefined> = process.env): {
  databaseUrl: string
  payloadSecret: string
} {
  const databaseUrl = source.DATABASE_URL ?? ''
  const payloadSecret = source.PAYLOAD_SECRET ?? ''
  const problems: string[] = []

  const addressProblem = databaseAddressProblem(databaseUrl)
  if (addressProblem) problems.push(addressProblem)
  if (!payloadSecret.trim()) problems.push('PAYLOAD_SECRET is missing')
  else if (payloadSecret.includes('<')) problems.push('PAYLOAD_SECRET still holds a placeholder')
  else if (payloadSecret.length < 32) problems.push('PAYLOAD_SECRET must be at least 32 characters')

  if (problems.length > 0) {
    throw new Error(`Cannot start: ${problems.join('; ')}. Set them in .env (see .env.example).`)
  }
  return { databaseUrl, payloadSecret }
}

/** Refuses an address the driver would not read as it looks. */
function databaseAddressProblem(value: string): string | undefined {
  if (!value) return 'DATABASE_URL is missing'
  if (value !== value.trim() || /^["']|["']$/.test(value) || value.includes('<')) {
    return 'DATABASE_URL has spaces or quotes around it, or still holds a placeholder'
  }
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return 'DATABASE_URL is not a database address'
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || url.pathname.length < 2) {
    return 'DATABASE_URL must be a postgres:// address with a host and a database name'
  }
  // The driver lets these replace the host or login written in the address.
  if (['host', 'port', 'user', 'password'].some((name) => url.searchParams.has(name))) {
    return 'DATABASE_URL must not set host, port, user or password after ?'
  }
}
