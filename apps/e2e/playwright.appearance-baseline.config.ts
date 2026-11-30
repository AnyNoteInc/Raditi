import { defineConfig } from '@playwright/test'

import site from './playwright.site.config.ts'

// И8 of the account's look (docs/plan/109-appearance.md, §E.9): a user with no look sees the
// cabinet as it was before plan 109, pixel for pixel. A local tool on the stand of the site run,
// not a gate: the shots depend on the browser build and the fonts of the machine, so a record is
// compared only where it was taken (tests/site/appearance-baseline.spec.ts says how).
//   APPEARANCE_BASELINE_DIR=<directory> node_modules/.bin/playwright test \
//     -c playwright.appearance-baseline.config.ts [--update-snapshots]

// eslint-disable-next-line turbo/no-undeclared-env-vars -- Directory of a local tool, outside Turbo tasks.
const directory = process.env.APPEARANCE_BASELINE_DIR
if (directory === undefined || directory.trim() === '')
  throw new Error('APPEARANCE_BASELINE_DIR names the directory of the shots')

const servers = site.webServer
const webServers = servers === undefined ? [] : Array.isArray(servers) ? servers : [servers]

export default defineConfig({
  ...site,
  // The two passes may run on trees with different .env files (a worktree has none): what web
  // draws from a setting of the machine is switched off in both. No microphone in the chat's field.
  webServer: webServers.map((server) =>
    server.name === 'Web'
      ? {
          ...server,
          env: {
            ...server.env,
            YANDEX_SPEECHKIT_API_KEY: '',
            YANDEX_SPEECHKIT_FOLDER_ID: '',
            YANDEX_SPEECHKIT_URL: '',
          },
        }
      : server,
  ),
  testDir: './tests/site',
  testMatch: 'appearance-baseline.spec.ts',
  testIgnore: [],
  outputDir: './test-results/appearance-baseline',
  snapshotPathTemplate: `${directory}/{arg}{ext}`,
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
})
