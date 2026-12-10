import assert from 'node:assert/strict'
import { test } from 'node:test'

import { buildBakeDefinition, IMAGE_SPECS, planReleaseImages } from './plan-images.mjs'

const fakePrevEnv = IMAGE_SPECS.map(
  (spec) => `${spec.variable}=ghcr.io/o/raditi/${spec.image}@sha256:${'a'.repeat(64)}`,
).join('\n')

test('rebuilds only web when only apps/web source files change', () => {
  const plan = planReleaseImages({
    changedFiles: ['apps/web/src/components/chat/composer.tsx', 'docs/plan/115.md'],
    prevImagesText: fakePrevEnv,
  })
  assert.deepEqual(
    plan.toBuild.map((s) => s.image),
    ['web'],
  )
  assert.equal(plan.carried.size, IMAGE_SPECS.length - 1)
  assert.deepEqual(
    plan.groups.map((g) => g.group),
    ['web'],
  )
})

test('rebuilds only core (not migrate or sandbox) when apps/core source changes', () => {
  const plan = planReleaseImages({
    changedFiles: ['apps/core/src/tasks/pass-runner.ts'],
    prevImagesText: fakePrevEnv,
  })
  assert.deepEqual(
    plan.toBuild.map((s) => s.image),
    ['core'],
  )
})

test('ignores unit tests and README edits thanks to .dockerignore', () => {
  const plan = planReleaseImages({
    changedFiles: [
      'apps/web/src/components/chat/composer.test.tsx',
      'packages/domain/src/billing/credits.test.ts',
      'apps/core/README.md',
    ],
    prevImagesText: fakePrevEnv,
  })
  assert.deepEqual(plan.toBuild, [])
  assert.equal(plan.carried.size, IMAGE_SPECS.length)
})

test('rebuilds DB-dependent apps and migrate in one core bake group when prisma changes, skipping sandbox & preview-infra', () => {
  const plan = planReleaseImages({
    changedFiles: ['packages/db/prisma/schema.prisma'],
    prevImagesText: fakePrevEnv,
  })
  const images = new Set(plan.toBuild.map((s) => s.image))
  assert.ok(images.has('core') && images.has('migrate') && images.has('web'))
  assert.ok(!images.has('runner') && !images.has('sandbox') && !images.has('preview-browser'))
  const coreGroup = plan.groups.find((g) => g.group === 'core')
  assert.deepEqual(
    coreGroup?.specs.map((s) => s.image),
    ['core', 'migrate'],
  )
})

test('rebuilds only preview-browser when infra/preview/browser-server.mjs changes, and sandbox targets on infra/sandbox/Dockerfile', () => {
  const browserPlan = planReleaseImages({
    changedFiles: ['infra/preview/browser-server.mjs'],
    prevImagesText: fakePrevEnv,
  })
  assert.deepEqual(
    browserPlan.toBuild.map((s) => s.image),
    ['preview-browser'],
  )

  const sandboxPlan = planReleaseImages({
    changedFiles: ['infra/sandbox/Dockerfile'],
    prevImagesText: fakePrevEnv,
  })
  assert.deepEqual(
    sandboxPlan.toBuild.map((s) => s.image),
    ['sandbox', 'sandbox-gw', 'network-guard', 'watchdog', 'client-egress'],
  )
  assert.equal(sandboxPlan.groups.length, 1)
})

test('rebuilds all 15 images when previous images.env is missing or rebuildAll is set', () => {
  const noPrev = planReleaseImages({
    changedFiles: ['apps/web/src/app/page.tsx'],
    prevImagesText: '',
  })
  assert.equal(noPrev.toBuild.length, IMAGE_SPECS.length)

  const forced = planReleaseImages({
    changedFiles: ['docs/spec.md'],
    prevImagesText: fakePrevEnv,
    rebuildAll: true,
  })
  assert.equal(forced.toBuild.length, IMAGE_SPECS.length)
})

test('buildBakeDefinition emits valid linux/amd64 bake targets with context-relative Dockerfiles', () => {
  const coreSpecs = IMAGE_SPECS.filter((s) => s.group === 'core')
  const bake = buildBakeDefinition({
    specs: coreSpecs,
    registry: 'ghcr.io/o/raditi',
    version: '1.100.0',
    revision: '0'.repeat(40),
    sourceUrl: 'https://github.com/o/raditi',
  })
  assert.deepEqual(bake.group.default.targets, ['core', 'migrate'])
  assert.equal(bake.target.core.dockerfile, 'apps/core/Dockerfile')
  assert.equal(bake.target.core.target, 'runtime')
  assert.equal(bake.target.migrate.target, 'migrate')
  assert.deepEqual(bake.target.core.tags, ['ghcr.io/o/raditi/core:1.100.0'])

  const previewSpecs = IMAGE_SPECS.filter((s) => s.group === 'preview-infra')
  const previewBake = buildBakeDefinition({
    specs: previewSpecs,
    registry: 'ghcr.io/o/raditi',
    version: '1.100.0',
    revision: '0'.repeat(40),
    sourceUrl: 'https://github.com/o/raditi',
  })
  assert.equal(previewBake.target['preview-tools'].context, 'infra/preview')
  assert.equal(previewBake.target['preview-tools'].dockerfile, 'Dockerfile')
  assert.equal(previewBake.target['preview-browser'].context, 'infra/preview')
  assert.equal(previewBake.target['preview-browser'].dockerfile, 'Dockerfile')
})
