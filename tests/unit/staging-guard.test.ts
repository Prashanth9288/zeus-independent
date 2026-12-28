// B-2.9 (Done when: "a stranger without the password sees nothing"): on staging (ZI_PAGE_GUARD=password) the shared
// password covers the admin and the private API too, so nobody without it can open the admin or create the first
// account (whoever creates it becomes the owner). The public routes stay open (the host's health check, the click
// beacon), and production and this computer keep their rules: the admin there keeps its own sign-in.
import { describe, expect, it } from 'vitest'

import { guardRequest } from '@/server/security/page-guard'

const PASSWORD = 'made-up-staging-password-for-tests'
const STAGING = { NODE_ENV: 'production', ZI_PAGE_GUARD: 'password', ZI_STAGING_PASSWORD: PASSWORD }
const PRODUCTION = { NODE_ENV: 'production', SHOPIFY_APP_PROXY_SECRET: 'made-up-proxy-secret' }
const basic = (password: string) => `Basic ${Buffer.from(`anyone:${password}`).toString('base64')}`
let address = 0
const at = (env: Record<string, string>, pathname: string, authorization: string | null = null, rawQuery = '') =>
  guardRequest({ pathname, rawQuery, authorization, clientAddress: `198.51.100.${address++ % 250}` }, env, Date.now())

const PRIVATE = ['/admin', '/admin/create-first-user', '/admin/login', '/admin/collections/users', '/api/users/first-register', '/api/users/me', '/api/graphql', '/api/cron/fx']

describe('staging: the password covers the admin and the private API', () => {
  it('asks for the password there', () => {
    for (const path of PRIVATE) expect(at(STAGING, path), path).toMatchObject({ pass: false, status: 401 })
  })

  it('refuses a wrong password and lets the right one through', () => {
    for (const path of PRIVATE) {
      expect(at(STAGING, path, basic('wrong')), path).toMatchObject({ pass: false, status: 401 })
      expect(at(STAGING, path, basic(PASSWORD)), path).toEqual({ pass: true })
    }
  })

  it('still refuses the admin through the App Proxy, even with the password', () => {
    expect(at(STAGING, '/admin', basic(PASSWORD), 'path_prefix=%2Fapps%2Fzi')).toMatchObject({ pass: false, status: 403 })
  })

  it('is a setup fault (500) for the admin too when no password is set', () => {
    expect(at({ NODE_ENV: 'production', ZI_PAGE_GUARD: 'password' }, '/admin')).toMatchObject({ pass: false, status: 500 })
  })

  it('keeps the public routes and the built files open', () => {
    for (const path of ['/api/health', '/api/enquiry-click', '/api/quote-lead', '/_next/static/chunks/a.js', '/favicon.ico']) {
      expect(at(STAGING, path), path).toEqual({ pass: true })
    }
  })
})

describe('production and this computer keep their rules', () => {
  it('production: the admin and the private API keep their own sign-in, with no signature needed', () => {
    for (const path of PRIVATE) expect(at(PRODUCTION, path), path).toEqual({ pass: true })
  })

  it('this computer (off): everything goes through', () => {
    for (const path of PRIVATE) expect(at({ NODE_ENV: 'development', ZI_PAGE_GUARD: 'off' }, path), path).toEqual({ pass: true })
  })
})
