// What the parts of `pnpm verify:artifacts` share: the scope a tool is called with, a bucket kept
// in memory and the render pool of apps/browser on a Chromium of this machine.

import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

/** The scope a tool of the MCP gateway is called with: the first turn of a task, nothing leased. */
export const toolScope = (taskId, workspaceId) => ({
  keyId: randomUUID(),
  taskId,
  workspaceId,
  sessionId: 'synthetic',
  turn: 1,
  firstEpoch: 1,
  epoch: 1,
  requirements: { repository: false, browser: false },
})

/** A memory of the artifacts bucket: what the renderer reads and core writes. */
export function memoryBucket() {
  const objects = new Map()
  return {
    objects,
    async put(_bucket, key, body) {
      objects.set(key, Buffer.from(body))
    },
    async delete(_bucket, key) {
      objects.delete(key)
    },
    async exists(_bucket, key) {
      return objects.has(key)
    },
    async get(_bucket, key) {
      const bytes = objects.get(key)
      return bytes === undefined
        ? null
        : (async function* () {
            yield bytes
          })()
    },
  }
}

/**
 * The render pool on Playwright's Chromium, or on a system Chrome where it is not installed (a
 * machine of a developer), with the Chromium and the path a part may launch a browser of its own by.
 */
export async function chromiumPool(root, containers = 1) {
  const { createPlaywrightFrameRenderer } = await import(
    resolve(root, 'packages/browser-providers/src/render/index.ts')
  )
  const { RenderPool } = await import(resolve(root, 'apps/browser/src/render/render-pool.ts'))
  const { chromium } = (
    await import(
      resolve(
        root,
        'node_modules/.pnpm/playwright-core@1.63.0/node_modules/playwright-core/index.js',
      )
    )
  ).default
  const executablePath = [
    chromium.executablePath(),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find((path) => existsSync(path))
  const pool = new RenderPool({
    runtime: null,
    local: true,
    containers,
    create: (target) =>
      createPlaywrightFrameRenderer(
        'launch' in target && executablePath ? { ...target, executablePath } : target,
      ),
  })
  return { chromium, executablePath, pool }
}
