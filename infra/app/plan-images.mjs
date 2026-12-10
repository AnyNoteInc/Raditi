// Plans which release Docker images need rebuilding since the previous release tag, groups them
// by Dockerfile for `docker buildx bake`, and carries forward digests of unchanged images from
// the previous release's images.env.
//
//   node infra/app/plan-images.mjs --tag v1.100.0 --revision <sha> --registry ghcr.io/o/raditi \
//     --out-dir /tmp/plan [--prev-tag v1.99.0] [--prev-images /tmp/prev-images.env] [--rebuild-all]
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, matchesGlob } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const DEFAULT_ROOT = fileURLToPath(new URL('../../', import.meta.url))
const DIGEST_LINE = /^([A-Z_]+_IMAGE)=(\S+@sha256:[0-9a-f]{64})$/

const WORKSPACE_GLOBAL_INPUTS = [
  '.nvmrc',
  '.dockerignore',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
  'packages/typescript-config/',
]

/** All 15 release images in canonical images.env order, grouped by Dockerfile for buildx bake. */
export const IMAGE_SPECS = [
  {
    group: 'web',
    image: 'web',
    file: 'apps/web/Dockerfile',
    context: '.',
    target: 'runtime',
    variable: 'WEB_IMAGE',
    workspace: 'apps/web',
  },
  {
    group: 'core',
    image: 'core',
    file: 'apps/core/Dockerfile',
    context: '.',
    target: 'runtime',
    variable: 'CORE_IMAGE',
    workspace: 'apps/core',
  },
  {
    group: 'core',
    image: 'migrate',
    file: 'apps/core/Dockerfile',
    context: '.',
    target: 'migrate',
    variable: 'MIGRATE_IMAGE',
    workspace: 'packages/db',
    extraPaths: ['apps/core/Dockerfile', 'infra/app/migrate-image.mjs'],
  },
  {
    group: 'llm',
    image: 'llm',
    file: 'apps/llm/Dockerfile',
    context: '.',
    target: 'runtime',
    variable: 'LLM_IMAGE',
    workspace: 'apps/llm',
  },
  {
    group: 'mcp',
    image: 'mcp',
    file: 'apps/mcp/Dockerfile',
    context: '.',
    target: 'runtime',
    variable: 'MCP_IMAGE',
    workspace: 'apps/mcp',
  },
  {
    group: 'preview',
    image: 'preview',
    file: 'apps/preview/Dockerfile',
    context: '.',
    target: 'runtime',
    variable: 'PREVIEW_GATEWAY_IMAGE',
    workspace: 'apps/preview',
  },
  {
    group: 'runner',
    image: 'runner',
    file: 'apps/runner/Dockerfile',
    context: '.',
    target: 'runtime',
    variable: 'RUNNER_IMAGE',
    workspace: 'apps/runner',
  },
  {
    group: 'browser',
    image: 'browser',
    file: 'apps/browser/Dockerfile',
    context: '.',
    target: 'runtime',
    variable: 'BROWSER_WORKER_IMAGE',
    workspace: 'apps/browser',
  },
  {
    group: 'sandbox',
    image: 'sandbox',
    file: 'infra/sandbox/Dockerfile',
    context: '.',
    target: 'runtime',
    variable: 'SANDBOX_IMAGE',
    paths: [
      '.dockerignore',
      'infra/sandbox/Dockerfile',
      'infra/sandbox/skills/',
      'packages/agent-drivers/cli/',
      'packages/sandbox-providers/runtime/',
    ],
  },
  {
    group: 'sandbox',
    image: 'sandbox-gw',
    file: 'infra/sandbox/Dockerfile',
    context: '.',
    target: 'gateway',
    variable: 'SANDBOX_GATEWAY_IMAGE',
    paths: [
      'infra/sandbox/Dockerfile',
      'infra/sandbox/gateway.mjs',
      'infra/sandbox/client-egress.mjs',
    ],
  },
  {
    group: 'sandbox',
    image: 'network-guard',
    file: 'infra/sandbox/Dockerfile',
    context: '.',
    target: 'network-guard',
    variable: 'SANDBOX_NETWORK_GUARD_IMAGE',
    paths: [
      'infra/sandbox/Dockerfile',
      'infra/sandbox/network-guard.mjs',
      'infra/sandbox/host-firewall.mjs',
    ],
  },
  {
    group: 'sandbox',
    image: 'watchdog',
    file: 'infra/sandbox/Dockerfile',
    context: '.',
    target: 'watchdog',
    variable: 'SANDBOX_WATCHDOG_IMAGE',
    paths: ['infra/sandbox/Dockerfile', 'infra/sandbox/watchdog.mjs'],
  },
  {
    group: 'sandbox',
    image: 'client-egress',
    file: 'infra/sandbox/Dockerfile',
    context: '.',
    target: 'client-egress',
    variable: 'BROWSER_EGRESS_IMAGE',
    paths: ['infra/sandbox/Dockerfile', 'infra/sandbox/client-egress.mjs'],
  },
  {
    group: 'preview-infra',
    image: 'preview-tools',
    file: 'infra/preview/Dockerfile',
    context: 'infra/preview',
    target: 'tools',
    variable: 'BROWSER_FORWARDER_IMAGE',
    paths: ['infra/preview/Dockerfile', 'infra/preview/forward.mjs'],
  },
  {
    group: 'preview-infra',
    image: 'preview-browser',
    file: 'infra/preview/Dockerfile',
    context: 'infra/preview',
    target: 'browser',
    variable: 'BROWSER_IMAGE',
    paths: [
      'infra/preview/Dockerfile',
      'infra/preview/browser/',
      'infra/preview/browser-server.mjs',
    ],
  },
]

export function parseImagesEnv(text) {
  const map = new Map()
  for (const line of String(text ?? '').split('\n')) {
    const match = DIGEST_LINE.exec(line.trim())
    if (match) map.set(match[1], match[2])
  }
  return map
}

function dockerIgnoreMatcher(root) {
  const path = join(root, '.dockerignore')
  if (!existsSync(path)) return () => false
  const lines = readFileSync(path, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
  return (file) => {
    const parts = file.split('/')
    const prefixes = parts.map((_, index) => parts.slice(0, index + 1).join('/'))
    let ignored = false
    for (const line of lines) {
      const kept = line.startsWith('!')
      const pattern = kept ? line.slice(1) : line
      if (prefixes.some((prefix) => matchesGlob(prefix, pattern))) ignored = !kept
    }
    return ignored
  }
}

function loadWorkspaceGraph(root) {
  const byName = new Map()
  const depsByDir = new Map()
  for (const parent of ['apps', 'packages']) {
    const base = join(root, parent)
    if (!existsSync(base)) continue
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const dir = `${parent}/${entry.name}`
      const manifestPath = join(root, dir, 'package.json')
      if (!existsSync(manifestPath)) continue
      const pkg = JSON.parse(readFileSync(manifestPath, 'utf8'))
      byName.set(pkg.name, dir)
      const allDeps = { ...pkg.dependencies, ...pkg.devDependencies }
      const workspaceDeps = Object.entries(allDeps)
        .filter(([, ver]) => String(ver).startsWith('workspace:'))
        .map(([name]) => name)
      depsByDir.set(dir, workspaceDeps)
    }
  }
  const transitive = (startDir) => {
    const seen = new Set([startDir])
    const queue = [startDir]
    while (queue.length > 0) {
      const current = queue.shift()
      for (const name of depsByDir.get(current) ?? []) {
        const depDir = byName.get(name)
        if (depDir && !seen.has(depDir)) {
          seen.add(depDir)
          queue.push(depDir)
        }
      }
    }
    return [...seen]
  }
  return { transitive }
}

const matchesRule = (file, rule) => (rule.endsWith('/') ? file.startsWith(rule) : file === rule)

export function planReleaseImages({
  root = DEFAULT_ROOT,
  changedFiles = null,
  prevImagesText = '',
  rebuildAll = false,
}) {
  const prev = parseImagesEnv(prevImagesText)
  const ignored = dockerIgnoreMatcher(root)
  const { transitive } = loadWorkspaceGraph(root)
  const relevantWorkspaceFiles =
    changedFiles === null
      ? null
      : changedFiles.filter((file) => file === '.dockerignore' || !ignored(file))

  const toBuild = []
  const carried = new Map()

  for (const spec of IMAGE_SPECS) {
    const previousRef = prev.get(spec.variable)
    if (rebuildAll || !previousRef || changedFiles === null) {
      toBuild.push(spec)
      continue
    }
    let dirty
    if (spec.workspace) {
      const workspaceRules = [
        ...WORKSPACE_GLOBAL_INPUTS,
        ...transitive(spec.workspace).map((dir) => `${dir}/`),
      ]
      const extraRules = spec.extraPaths ?? []
      dirty =
        relevantWorkspaceFiles.some((file) =>
          workspaceRules.some((rule) => matchesRule(file, rule)),
        ) || changedFiles.some((file) => extraRules.some((rule) => matchesRule(file, rule)))
    } else {
      dirty = changedFiles.some((file) => spec.paths.some((rule) => matchesRule(file, rule)))
    }
    if (dirty) toBuild.push(spec)
    else carried.set(spec.variable, previousRef)
  }

  const groups = new Map()
  for (const spec of toBuild) {
    const list = groups.get(spec.group) ?? []
    list.push(spec)
    groups.set(spec.group, list)
  }

  return {
    toBuild,
    carried,
    groups: [...groups.entries()].map(([group, specs]) => ({ group, specs })),
  }
}

export function buildBakeDefinition({ specs, registry, version, revision, sourceUrl }) {
  const targets = {}
  for (const spec of specs) {
    targets[spec.image] = {
      context: spec.context,
      dockerfile: spec.file,
      target: spec.target,
      platforms: ['linux/amd64'],
      tags: [`${registry}/${spec.image}:${version}`],
      labels: {
        'org.opencontainers.image.source': sourceUrl,
        'org.opencontainers.image.revision': revision,
        'org.opencontainers.image.version': version,
        'org.opencontainers.image.title': `raditi-${spec.image}`,
      },
      'cache-from': [`type=registry,ref=${registry}/${spec.image}:buildcache`],
      'cache-to': [
        `type=registry,ref=${registry}/${spec.image}:buildcache,mode=max,image-manifest=true,oci-mediatypes=true,ignore-error=true`,
      ],
    }
  }
  return {
    group: { default: { targets: specs.map((spec) => spec.image) } },
    target: targets,
  }
}

function main() {
  const { values } = parseArgs({
    options: {
      tag: { type: 'string' },
      revision: { type: 'string' },
      registry: { type: 'string' },
      'source-url': { type: 'string' },
      'prev-tag': { type: 'string' },
      'prev-images': { type: 'string' },
      'rebuild-all': { type: 'boolean', default: false },
      'bake-images': { type: 'string' },
      'bake-out': { type: 'string' },
      'out-dir': { type: 'string' },
    },
  })
  const { tag, revision, registry } = values
  const version = (tag ?? '').replace(/^v/, '')
  const sourceUrl = values['source-url'] ?? ''

  if (values['bake-images']) {
    if (!tag || !revision || !registry || !values['bake-out']) {
      throw new Error('Required with --bake-images: --tag, --revision, --registry, --bake-out')
    }
    const wanted = new Set(values['bake-images'].split(',').filter(Boolean))
    const specs = IMAGE_SPECS.filter((s) => wanted.has(s.image))
    if (specs.length === 0) throw new Error(`Unknown images: ${values['bake-images']}`)
    const def = buildBakeDefinition({ specs, registry, version, revision, sourceUrl })
    writeFileSync(values['bake-out'], `${JSON.stringify(def, null, 2)}\n`)
    return
  }

  const outDir = values['out-dir']
  if (!tag || !revision || !registry || !outDir) {
    throw new Error('Required: --tag, --revision, --registry, --out-dir')
  }
  const prevImagesText =
    values['prev-images'] && existsSync(values['prev-images'])
      ? readFileSync(values['prev-images'], 'utf8')
      : ''

  let changedFiles = null
  if (!values['rebuild-all'] && values['prev-tag'] && prevImagesText) {
    const out = execFileSync('git', ['diff', '--name-only', `${values['prev-tag']}..${revision}`], {
      cwd: DEFAULT_ROOT,
      encoding: 'utf8',
    })
    changedFiles = out.split('\n').filter(Boolean)
  }

  const plan = planReleaseImages({
    root: DEFAULT_ROOT,
    changedFiles,
    prevImagesText,
    rebuildAll: Boolean(values['rebuild-all']),
  })

  mkdirSync(join(outDir, 'bake'), { recursive: true })
  const matrix = []
  for (const { group, specs } of plan.groups) {
    const bakeFile = `bake/${group}.json`
    const definition = buildBakeDefinition({ specs, registry, version, revision, sourceUrl })
    writeFileSync(join(outDir, bakeFile), `${JSON.stringify(definition, null, 2)}\n`)
    matrix.push({
      group,
      images: specs.map((s) => s.image).join(','),
      bake: bakeFile,
    })
  }
  writeFileSync(join(outDir, 'matrix.json'), `${JSON.stringify(matrix)}\n`)
  const carriedLines = IMAGE_SPECS.filter((s) => plan.carried.has(s.variable)).map(
    (s) => `${s.variable}=${plan.carried.get(s.variable)}`,
  )
  writeFileSync(
    join(outDir, 'carried.env'),
    carriedLines.length ? `${carriedLines.join('\n')}\n` : '',
  )
  const manifest = IMAGE_SPECS.map((s) => ({
    image: s.image,
    variable: s.variable,
    group: s.group,
    rebuild: !plan.carried.has(s.variable),
  }))
  writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(
    `plan-images: building ${plan.toBuild.length}/${IMAGE_SPECS.length} images in ${matrix.length} group(s), carrying forward ${plan.carried.size}`,
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
