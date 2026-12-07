import { config } from './packages/eslint-config/base.js'

// The config of every workspace that has none of its own: ESLint looks for it upwards from the
// file it lints. apps/web, apps/e2e, packages/ui and packages/domain keep theirs. The base comes
// by its path, so the root needs no dependency of its own. Its ignores are written from a
// workspace: here they are said again from the root. Nothing outside the workspaces is linted.
export default [
  {
    ignores: [
      '*',
      '!apps/',
      '!packages/',
      '{apps,packages}/*/{dist,coverage,.turbo,.vitest}/**',
      '{apps,packages}/*/src/generated/**',
    ],
  },
  ...config,
]
