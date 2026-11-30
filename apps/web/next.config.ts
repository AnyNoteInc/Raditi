import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { loadEnvConfig } from '@next/env'
import createMDX from '@next/mdx'
import type { NextConfig } from 'next'

/** The monorepo root (pnpm-workspace.yaml), walking up from `startDir`. */
function findWorkspaceRoot(startDir: string): string | undefined {
  for (let dir = startDir; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir
    if (dirname(dir) === dir) return undefined
  }
}

// Next reads .env files only from the app directory, while the monorepo keeps one .env at the
// root. Next has already called loadEnvConfig for apps/web, so a forced reload is needed; it
// never overrides variables that are already exported (CI, containers). The standalone server
// does not run this file: in production the environment comes from the container.
const workspaceRoot = findWorkspaceRoot(process.cwd())
if (workspaceRoot) {
  loadEnvConfig(workspaceRoot, process.env.NODE_ENV === 'development', undefined, true)
}

const withMDX = createMDX({
  extension: /\.(md|mdx)$/,
  // Plugin names, not functions: Turbopack passes loader options to Rust.
  options: { remarkPlugins: ['remark-gfm'] },
})

// The policy of every route, fixed when this file loads (`next build` in production): it frames
// no page of the agent, whose address belongs to the environment, not to the image. proxy.ts
// sends the same policy on every page with this environment's domain of pages added;
// both come from src/lib/content-security-policy.ts, which this file does not import — Next
// loads it before any bundler, and a relative import would resolve against the working
// directory. next-config.test.ts checks the two are one policy.
// TODO(M8): full CSP (script-src with per-request nonces from the proxy, plus
// smartcaptcha.cloud.yandex.ru for the captcha script).
const contentSecurityPolicy = [
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "img-src 'self' data: blob: https://smartcaptcha.cloud.yandex.ru",
  "font-src 'self'",
  "frame-src 'self' https://smartcaptcha.cloud.yandex.ru",
].join('; ')

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: contentSecurityPolicy },
  // The microphone of the cabinet itself: dictation into the field (docs/plan/75, ВВ16).
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=()' },
  // Production is served over https only (APP_URL is checked); browsers ignore it on plain http.
  ...(process.env.NODE_ENV === 'production'
    ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }]
    : []),
]

const nextConfig: NextConfig = {
  output: 'standalone',
  // Keep the development indicator clear of the account menu at the sidebar's foot.
  devIndicators: { position: 'bottom-right' },
  poweredByHeader: false,
  // Types are checked once, by `turbo typecheck` (tsgo, TS 7); `next build` would check them
  // again with its own TypeScript 6 and add 15-60 s to every build of the image.
  typescript: { ignoreBuildErrors: true },
  // Workspace packages ship TypeScript sources (NodeNext imports with .ts extensions).
  transpilePackages: [
    '@repo/auth',
    '@repo/billing',
    '@repo/db',
    '@repo/doc-render',
    '@repo/domain',
    '@repo/mail',
    '@repo/notifications',
    '@repo/observability',
    '@repo/storage',
    '@repo/trpc',
    '@repo/ui',
    '@repo/vault',
    '@repo/yookassa',
  ],
  // Loaded by Node at runtime instead of being bundled: the pg driver and Prisma's runtime.
  serverExternalPackages: ['pg', '@prisma/client', '@prisma/adapter-pg'],
  ...(workspaceRoot ? { outputFileTracingRoot: workspaceRoot } : {}),
  experimental: {
    // Next copies the body of every request that passes proxy.ts into memory and holds it until
    // the request ends, for any sender; the default is 10 MB. Past the limit the route gets the
    // body cut off, and only the server log says so. A page takes a body only as a server
    // action, which Next limits to 1 MB by itself, and the other API routes read far less
    // (server/body-limit.ts). The routes that take a file do not pass the proxy at all
    // (proxy.ts, `config.matcher`).
    proxyClientMaxBodySize: '1mb',
  },
  async headers() {
    // Every path but a page of the agent (`/v/<token>`, docs/plan/67-agent-documents.md, Д3): Next
    // sets these before a route answers and never lets the route replace them, and a page needs
    // its own sandboxed policy. On the cabinet's host /v/ is not found (proxy.ts). The edit frame of
    // a screen (`/api/artifact-frame/<token>`, docs/plan/88-artifacts.md, Ар9) sends its own too.
    return [
      { source: '/((?!v/|api/artifact-frame/).*)', headers: securityHeaders },
      // The page of a link to an artifact (docs/plan/88-artifacts.md, Ар33; spike 8): a later entry,
      // so its Referrer-Policy wins over the general one — the fragment never leaves in a Referer.
      {
        source: '/a',
        headers: [
          { key: 'Cache-Control', value: 'no-store' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
    ]
  },
}

export default withMDX(nextConfig)
