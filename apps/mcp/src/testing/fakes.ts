// Test doubles for the mcp role: its configuration as a test env gives it, and the infra fakes
// every role app shares. Only for *.test.ts files (excluded from the build).
import { loadMcpConfig, type McpConfig } from '../config/config.ts'

export { fakeInfra, TEST_METRICS_TOKEN, type FakeInfra } from '@repo/service-runtime/testing/fakes'

const testEnv = {
  APP_ENV: 'test',
  DATABASE_URL: 'postgresql://raditi:raditi@localhost:5432/raditi_test',
  VAULT_ADDR: 'http://localhost:8200',
  VAULT_DEV_ROOT_TOKEN: 'raditi-dev-root',
}

export function testMcpConfig(): McpConfig {
  return loadMcpConfig(testEnv)
}

/**
 * A tool of another family than those every turn is offered — the artifacts (docs/plan/88-
 * artifacts.md, Ар22), the scheduled tasks (docs/plan/82-scheduled-tasks.md, Зп31), the page
 * reader (docs/plan/101-harness-reliability.md, К1) and the look of the cabinet of the chat's
 * author (docs/plan/109-appearance.md, §C.1): a test of another family's list leaves `artifact_*`,
 * `schedule_*`, `read_page` and `appearance_*` out; those families test their own.
 */
export const notDocTool = (name: string): boolean =>
  !name.startsWith('artifact_') &&
  !name.startsWith('schedule_') &&
  !name.startsWith('appearance_') &&
  name !== 'read_page'
