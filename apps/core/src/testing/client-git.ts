import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import type { IssuedGitAccess } from '@repo/domain'

// The git of a test that stands for the client: its own author, no configuration of the machine.

const execute = promisify(execFile)
const env = (cwd: string) => ({
  PATH: process.env.PATH,
  HOME: cwd,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'Client',
  GIT_AUTHOR_EMAIL: 'client@example.test',
  GIT_COMMITTER_NAME: 'Client',
  GIT_COMMITTER_EMAIL: 'client@example.test',
})

export const git = async (cwd: string, ...args: string[]) =>
  (await execute('git', args, { cwd, encoding: 'buffer', env: env(cwd) })).stdout
export const gitText = async (cwd: string, ...args: string[]) =>
  (await git(cwd, ...args)).toString().trim()

/** The access to a remote that asks for none: a local bare repository. */
export const anonymous: IssuedGitAccess = {
  auth: { kind: 'anonymous' },
  basic: null,
  expiresAt: new Date(Date.now() + 60_000),
}
