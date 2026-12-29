// A-2.2: the only door the tunnel opens. It forwards reading requests for the trial pages and for the app's own built
// files, and answers 404 itself to everything else (/admin and /api among them), so nothing else of the running app is
// reachable from outside while the tunnel is open.
//
//   pnpm tsx "src/app/(frontend)/trial/gateway.ts"      listens on 127.0.0.1:3100, the app on 127.0.0.1:3000
//
// Point the tunnel at port 3100, never at the app.
import { createServer, request as ask, type Server } from 'node:http'

const PAGES = new Set(['/trial', '/trial/liquid'])
const FILES = /^\/_next\/static\/[A-Za-z0-9._~\-/()[\]%@]+$/
// Anything that could mean "go somewhere else" once a server tidies the address.
const TRICKS = /\.\.|\/\/|\\|%2e|%2f|%5c/i

/** The address to ask the app for, or null when the door stays shut. The path is judged as written, never tidied first. */
export function openPath(written: string): string | null {
  const at = written.indexOf('?')
  const path = at < 0 ? written : written.slice(0, at)
  const query = at < 0 ? '' : written.slice(at)
  if (TRICKS.test(path)) return null
  const page = path.length > 1 ? path.replace(/\/$/, '') : path
  if (PAGES.has(page)) return `${page}${query}`
  return FILES.test(path) ? `${path}${query}` : null
}

export function gateway(app: { host: string; port: number }): Server {
  return createServer((incoming, outgoing) => {
    const reading = incoming.method === 'GET' || incoming.method === 'HEAD'
    const path = reading ? openPath(incoming.url ?? '') : null
    if (path === null) {
      outgoing.writeHead(404, { 'content-type': 'text/plain', 'x-robots-tag': 'noindex, nofollow' })
      outgoing.end('Not found')
      return
    }
    // Only these two headers go through: no cookie, no password, nothing that changes how the app treats the request.
    const headers = { accept: incoming.headers.accept ?? '*/*', 'user-agent': incoming.headers['user-agent'] ?? 'zi-trial' }
    const forward = ask({ host: app.host, port: app.port, method: incoming.method, path, headers }, (answer) => {
      const back = { ...answer.headers }
      delete back['set-cookie']
      outgoing.writeHead(answer.statusCode ?? 502, back)
      answer.pipe(outgoing)
    })
    forward.on('error', () => {
      outgoing.writeHead(502)
      outgoing.end()
    })
    forward.end()
  })
}

if (process.argv[1]?.replaceAll('\\', '/').endsWith('/trial/gateway.ts')) {
  gateway({ host: '127.0.0.1', port: 3000 }).listen(3100, '127.0.0.1', () => {
    console.log('The door is open on http://127.0.0.1:3100 (only /trial, /trial/liquid and built files).')
  })
}
