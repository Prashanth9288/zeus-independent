import { withPayload } from '@payloadcms/next/withPayload'
import type { NextConfig } from 'next'
import path from 'path'
import { fileURLToPath } from 'url'

import { securityHeaders } from './src/lib/security-headers'

const __filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(__filename)

const nextConfig: NextConfig = {
  // Stop `next dev` writing instructions for AI agents into AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // B-2.4 (P2-31): every response carries the security headers (src/lib/security-headers.ts), and none names the
  // software it runs on.
  poweredByHeader: false,
  // The request guard (src/proxy.ts) must see the query exactly as Shopify signed it; without this Next removes its
  // own parameters (such as _rsc on in-site navigation) first, and every signed navigation would fail the check.
  skipProxyUrlNormalize: true,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders() }]
  },
  webpack: (webpackConfig) => {
    webpackConfig.resolve.extensionAlias = {
      '.cjs': ['.cts', '.cjs'],
      '.js': ['.ts', '.tsx', '.js', '.jsx'],
      '.mjs': ['.mts', '.mjs'],
    }

    return webpackConfig
  },
  turbopack: {
    root: path.resolve(dirname),
  },
}

export default withPayload(nextConfig, { devBundleServerPackages: false })
