import config from '@payload-config'
import { REST_POST } from '@payloadcms/next/routes'

// B-2.4 (go-live item 1): a sign-in no longer returns its token, not even to the Local API; it travels only in the
// zi-token cookie. Tests that need a signed-in request sign in the way the admin does and take the cookie's value.
const restPost = REST_POST(config)

export function signInResponse(email: string, password: string): Promise<Response> {
  return restPost(
    new Request('http://localhost:3000/api/users/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    }),
    { params: Promise.resolve({ slug: ['users', 'login'] }) },
  )
}

/** The value of the zi-token cookie a successful sign-in sets. */
export async function signInToken(email: string, password: string): Promise<string> {
  const response = await signInResponse(email, password)
  const token = /(?:^|,\s*)zi-token=([^;]+)/.exec(response.headers.get('set-cookie') ?? '')?.[1]
  if (response.status !== 200 || !token) throw new Error(`signing in as ${email} gave no cookie (${response.status})`)
  return token
}
