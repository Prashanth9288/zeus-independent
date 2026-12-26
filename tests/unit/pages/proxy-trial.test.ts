// A-2.2: the throw-away App Proxy trial page and the only door the tunnel opens to it. Nothing here needs a store.
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
}))

import TrialPage, { generateMetadata } from '@/app/(frontend)/trial/page'
import { GET } from '@/app/(frontend)/trial/liquid/route'
import { gateway, openPath } from '@/app/(frontend)/trial/gateway'

const HEAD = '<link rel="stylesheet" href="/_next/static/chunks/site.css" data-precedence="next"/>'
const on = () => vi.stubEnv('ZI_PROXY_TRIAL', '1')

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('the trial page', () => {
  it('is not there unless the trial is switched on', async () => {
    expect(() => TrialPage()).toThrow('NOT_FOUND')
    const answer = await GET(new Request('http://127.0.0.1:3000/trial/liquid'))
    expect(answer.status).toBe(404)
  })

  it('sets its own title, description and noindex, and writes links three ways', async () => {
    on()
    expect(await generateMetadata()).toMatchObject({
      title: 'ZI trial page',
      description: expect.stringContaining('set by the app'),
      robots: { index: false, follow: false },
    })
    const html = renderToStaticMarkup(TrialPage() as React.ReactElement)
    for (const href of ['/trial', 'trial', '/apps/zi']) expect(html).toContain(`href="${href}"`)
    expect(html).toContain('class="zi-root"')
    expect(html).toContain('zi-button')
  })

  it('has a Liquid answer for the store to wrap, with the app’s stylesheet at its public address', async () => {
    on()
    vi.stubEnv('ZI_PUBLIC_URL', 'https://made-up-tunnel.example.com')
    const fetched = vi.fn(async () => new Response(`<html><head>${HEAD}</head><body></body></html>`))
    vi.stubGlobal('fetch', fetched)
    const answer = await GET(new Request('http://127.0.0.1:3000/trial/liquid?shop=%7B%7B+customer.email+%7D%7D'))
    expect(answer.headers.get('content-type')).toBe('application/liquid; charset=utf-8')
    expect(answer.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    const body = await answer.text()
    expect(body).toContain('{{ shop.name }}')
    expect(body).toContain('href="https://made-up-tunnel.example.com/_next/static/chunks/site.css"')
    expect(body).toContain('data-zi-trial')
    // The store runs whatever Liquid it is given, so nothing from the request is ever written into the answer.
    expect(body).not.toContain('customer')
  })
})

describe('the door the tunnel opens', () => {
  it('lets through only the trial pages and the built files', () => {
    expect(openPath('/trial')).toBe('/trial')
    expect(openPath('/trial/?shop=a&signature=b')).toBe('/trial?shop=a&signature=b')
    expect(openPath('/trial/liquid')).toBe('/trial/liquid')
    expect(openPath('/_next/static/chunks/%5Broot%5D__a(b)._.js')).toBe('/_next/static/chunks/%5Broot%5D__a(b)._.js')
    for (const path of [
      '/', '/admin', '/api/users', '/trials', '/trial/other', '/brands/a', '/_next/image?url=x', '/_next/static',
      '/_next/static/../../admin', '/_next/static/%2e%2e/%2e%2e/admin', '/_next/static/..%2fadmin', '/_next/static\\..\\admin',
      '//admin', 'http://example.com/trial', '*',
    ]) {
      expect(openPath(path), path).toBeNull()
    }
  })

  describe('in front of a stand-in app', () => {
    const seen: { url?: string; cookie?: string; authorization?: string }[] = []
    let app: Server
    let door: Server
    const port = (server: Server) => (server.address() as AddressInfo).port
    const listen = (server: Server) => new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const ask = (method: string, path: string) =>
      new Promise<{ status: number; body: string; cookie: unknown }>((done, fail) => {
        const sent = request({ host: '127.0.0.1', port: port(door), method, path, headers: { cookie: 'a=b', authorization: 'Basic x' } }, (answer) => {
          let body = ''
          answer.on('data', (part) => (body += part))
          answer.on('end', () => done({ status: answer.statusCode!, body, cookie: answer.headers['set-cookie'] }))
        })
        sent.on('error', fail)
        sent.end()
      })

    beforeAll(async () => {
      app = createServer((incoming, outgoing) => {
        seen.push({ url: incoming.url, cookie: incoming.headers.cookie, authorization: incoming.headers.authorization })
        outgoing.writeHead(200, { 'set-cookie': 'payload-token=made-up', 'x-robots-tag': 'noindex' })
        outgoing.end('from the app')
      })
      await listen(app)
      door = gateway({ host: '127.0.0.1', port: port(app) })
      await listen(door)
    })
    afterAll(() => {
      door.close()
      app.close()
    })

    it('forwards the trial page without any cookie or password either way', async () => {
      expect(await ask('GET', '/trial')).toEqual({ status: 200, body: 'from the app', cookie: undefined })
      expect(seen).toEqual([{ url: '/trial', cookie: undefined, authorization: undefined }])
    })

    it('answers 404 itself to anything else, and to anything but reading', async () => {
      seen.length = 0
      expect((await ask('GET', '/admin')).status).toBe(404)
      expect((await ask('POST', '/trial')).status).toBe(404)
      expect(seen).toEqual([])
    })
  })
})
