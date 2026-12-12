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

/** Where the admin is opened from on this computer. Only these may send the login cookie when no address is set. */
const LOCAL_ADMIN_ORIGINS = ['http://127.0.0.1:3000', 'http://localhost:3000']

/**
 * The address the admin lives at (ZI_SERVER_URL), and so which sites may send the login cookie.
 * Unset means this computer only, on port 3000. A copy running anywhere else must set it: the login cookie is
 * ignored when it arrives from any other address, so pages would load but nothing could be saved.
 * The error never repeats what was typed, since it could hold a password.
 */
export function readServerUrl(source: Record<string, string | undefined> = process.env): {
  serverURL: string
  csrf: string[]
} {
  const value = source.ZI_SERVER_URL
  if (value === undefined || value === '') return { serverURL: '', csrf: [...LOCAL_ADMIN_ORIGINS] }

  let origin: string | undefined
  try {
    const url = new URL(value)
    const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    const isSecure = url.protocol === 'https:' || (url.protocol === 'http:' && isLocal)
    // Exactly an address: no spaces or quotes around it, no path, query, login or trailing slash.
    if (isSecure && url.origin === value) origin = url.origin
  } catch {
    // Not an address at all.
  }
  if (!origin) {
    throw new Error(
      'Cannot start: ZI_SERVER_URL must be only the address of the admin, such as https://admin.example.com ' +
        '(https, no path, no trailing slash). Leave it empty to use this computer only.',
    )
  }
  return { serverURL: origin, csrf: [origin] }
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
