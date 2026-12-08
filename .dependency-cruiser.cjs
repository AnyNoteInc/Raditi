// Ports and adapters (spec §6, CLAUDE.md «Как писать код»). Dependencies point inward:
//   apps (composition) → trpc (transport) → services → adapters → domain (core, ports)
// observability sits beside the layers: server-only helpers of the apps (health, metrics,
// bearer token, throttled error log) on domain and @prometheus-io/client; only apps import it.
// `$1` in `pathNot` back-references the package captured in `from.path`, so a package may
// import itself but not its peers.

const TOOLING = '^packages/(eslint-config|typescript-config)/'
const ADAPTERS =
  'db|storage|vault|git-providers|sandbox-providers|browser-providers|agent-drivers|llm-backends|snapshots|yookassa|mail|telegram|skill-sources|vk'
// A leaf: imports nothing of the repository. The apps import it; no tier rule of a package
// allows it.
const LEAVES = 'ip-address'
const SERVICES =
  'auth|notifications|billing|local-turns|turn-keys|browser-link|doc-render|doc-bridge'
// The frame and runtime of the apps (process start and stop, Nest wiring, health):
// app-side code that lives in a package, so it may use observability, which no library package may.
const RUNTIME = 'app-bootstrap|service-runtime'
// The runner engine core's cross-app tests drive through apps/core/src/testing/runner-side.ts
// (plan 56, decision 1): the files that speak the runner protocol, without the runner's modules.
const RUNNER_ENGINE =
  '^apps/runner/src/(core-api/core-client|sandbox-runner/sandbox-runner|reconciler/runner-reconciler)\\.ts$'
const RUNNER_SIDE = '^apps/core/src/testing/runner-side\\.ts$'
// Every package must belong to a layer; an unclassified one would bypass all rules.
const KNOWN = `^packages/(domain|observability|${ADAPTERS}|${SERVICES}|${RUNTIME}|${LEAVES}|trpc|ui|eslint-config|typescript-config)/`
const npm = (names) => [`node_modules/\\.pnpm/(${names})@`, `node_modules/(${names})/`]
const CORE_DEPS = 'zod|decimal\\.js'

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      comment: 'No cyclic dependencies between modules.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-unresolvable-repo-import',
      comment: 'An @repo/* import depcruise cannot resolve would silently bypass every rule below.',
      severity: 'error',
      from: { path: '^(packages|apps)/' },
      to: { couldNotResolve: true, path: '^@repo/' },
    },
    {
      name: 'no-unclassified-package',
      comment: 'Imports only packages that belong to a layer (add new packages to this config).',
      severity: 'error',
      from: { path: '^(apps|packages)/' },
      to: { path: '^packages/', pathNot: KNOWN },
    },
    {
      name: 'unclassified-package-imports-nothing',
      comment: 'A package outside the layer lists must not import other packages either.',
      severity: 'error',
      from: { path: '^packages/([^/]+)/', pathNot: KNOWN },
      to: { path: '^packages/', pathNot: '^packages/$1/' },
    },
    {
      name: 'domain-is-the-core',
      comment: 'packages/domain (ports, core logic) depends on no other @repo package.',
      severity: 'error',
      from: { path: '^packages/domain/' },
      to: { path: '^packages/', pathNot: ['^packages/domain/', TOOLING] },
    },
    {
      name: 'domain-no-infrastructure',
      comment:
        'The core stays free of I/O: no Node built-ins, no npm packages except zod and decimal.js.',
      severity: 'error',
      from: { path: '^packages/domain/src/', pathNot: '\\.test\\.ts$' },
      to: { dependencyTypesNot: ['local'], pathNot: npm(CORE_DEPS) },
    },
    {
      name: 'domain-tests-no-infrastructure',
      comment: 'Domain tests may add vitest, nothing else.',
      severity: 'error',
      from: { path: '^packages/domain/src/.*\\.test\\.ts$' },
      to: { dependencyTypesNot: ['local'], pathNot: npm(`${CORE_DEPS}|vitest`) },
    },
    {
      name: 'observability-imports-only-domain',
      comment:
        'packages/observability (health, metrics, error log of the server apps) builds on domain, Node built-ins and the Prometheus client only.',
      severity: 'error',
      from: { path: '^packages/observability/' },
      to: {
        dependencyTypesNot: ['core'],
        pathNot: [
          '^packages/(domain|observability)/',
          TOOLING,
          ...npm('@prometheus-io/client|vitest'),
        ],
      },
    },
    {
      name: 'observability-only-in-apps',
      comment:
        'Server helpers for the apps: no library package imports packages/observability, except the runtime shared by the role apps.',
      severity: 'error',
      from: {
        path: '^packages/([^/]+)/',
        pathNot: '^packages/(observability|service-runtime)/',
      },
      to: { path: '^packages/observability/' },
    },
    {
      name: 'adapters-depend-on-domain-only',
      comment: `Adapters (${ADAPTERS}) implement domain ports and never import each other.`,
      severity: 'error',
      from: { path: `^packages/(${ADAPTERS})/` },
      to: { path: '^packages/', pathNot: ['^packages/domain/', '^packages/$1/', TOOLING] },
    },
    {
      name: 'notifications-tier',
      comment: 'notifications composes only the delivery adapters.',
      severity: 'error',
      from: { path: '^packages/notifications/' },
      to: {
        path: '^packages/',
        pathNot: ['^packages/(domain|db|mail|telegram|notifications)/', TOOLING],
      },
    },
    {
      name: 'auth-tier',
      comment: 'auth composes db, mail and notifications; never trpc, ui or agent infrastructure.',
      severity: 'error',
      from: { path: '^packages/auth/' },
      to: {
        path: '^packages/',
        pathNot: ['^packages/(domain|db|mail|notifications|auth)/', TOOLING],
      },
    },
    {
      name: 'billing-tier',
      comment:
        'billing composes db, the payment shop and notifications; never auth, trpc, ui or agent infrastructure.',
      severity: 'error',
      from: { path: '^packages/billing/' },
      to: {
        path: '^packages/',
        pathNot: ['^packages/(domain|db|yookassa|notifications|billing)/', TOOLING],
      },
    },
    {
      name: 'local-turns-tier',
      comment:
        'local-turns composes the snapshots and nothing else: a runner VM holds no platform credentials.',
      severity: 'error',
      from: { path: '^packages/local-turns/' },
      to: { path: '^packages/', pathNot: ['^packages/(domain|snapshots|local-turns)/', TOOLING] },
    },
    {
      name: 'turn-keys-tier',
      comment:
        'turn-keys is what core and llm share of a turn key (format, call ledger, revocation): domain and db only; never the backend registry, the sandbox, trpc, ui or other services.',
      severity: 'error',
      from: { path: '^packages/turn-keys/' },
      to: {
        path: '^packages/',
        pathNot: ['^packages/(domain|db|turn-keys)/', TOOLING],
      },
    },
    {
      name: 'ip-address-is-a-leaf',
      comment:
        'ip-address parses and classifies addresses with node:net alone: it imports no package of the repository.',
      severity: 'error',
      from: { path: '^packages/ip-address/' },
      to: { path: '^packages/', pathNot: ['^packages/ip-address/', TOOLING] },
    },
    {
      name: 'app-bootstrap-tier',
      comment:
        'app-bootstrap is the frame of every app process (start, stop, logger, .env): domain only, so the runner can take it without a database or Redis.',
      severity: 'error',
      from: { path: '^packages/app-bootstrap/' },
      to: { path: '^packages/', pathNot: ['^packages/(domain|app-bootstrap)/', TOOLING] },
    },
    {
      name: 'service-runtime-tier',
      comment:
        'service-runtime wires Prisma and health for the apps with a database: domain, db and observability only (the network guard of its tests is test support).',
      severity: 'error',
      from: { path: '^packages/service-runtime/' },
      to: {
        path: '^packages/',
        pathNot: [
          '^packages/(domain|db|observability|service-runtime)/',
          '^packages/app-bootstrap/src/testing/',
          TOOLING,
        ],
      },
    },
    {
      name: 'doc-render-tier',
      comment:
        'doc-render draws the Markdown of the agent into HTML by one set of rules (docs/plan/69-pages.md, Ст11): it builds on the document rules of domain alone (the network guard of its tests is test support).',
      severity: 'error',
      from: { path: '^packages/doc-render/' },
      to: {
        path: '^packages/',
        pathNot: [
          '^packages/(domain|doc-render)/',
          '^packages/app-bootstrap/src/testing/',
          TOOLING,
        ],
      },
    },
    {
      name: 'doc-render-npm',
      comment:
        'doc-render is React, its server renderer, react-markdown and remark-gfm (Ст11): no MUI, no input or output, no unified pipeline of its own.',
      severity: 'error',
      from: { path: '^packages/doc-render/src/', pathNot: '\\.test\\.ts$' },
      to: {
        dependencyTypesNot: ['local', 'core'],
        pathNot: [
          '^packages/(domain|doc-render)/',
          ...npm(
            'react|react-dom|react-markdown|remark-gfm|@types/hast|@types/react|@types/react-dom',
          ),
          // The types of the hast tree: a module of @types/hast alone, which the cruiser leaves unresolved.
          '^hast$',
        ],
      },
    },
    {
      name: 'doc-bridge-tier',
      comment:
        'doc-bridge turns the Markdown of a section into the document of its editor and back (docs/plan/88-artifacts.md, §7.7): one module of the cabinet and the server, on nothing of the repository (the network guard of its tests is test support).',
      severity: 'error',
      from: { path: '^packages/doc-bridge/' },
      to: {
        path: '^packages/',
        pathNot: ['^packages/doc-bridge/', '^packages/app-bootstrap/src/testing/', TOOLING],
      },
    },
    {
      name: 'doc-bridge-npm',
      comment:
        'doc-bridge is the unified pipeline of remark with GFM and the serializer pinned exactly (§7.7): the canonical form depends on their versions.',
      severity: 'error',
      from: { path: '^packages/doc-bridge/src/', pathNot: '\\.test\\.ts$' },
      to: {
        dependencyTypesNot: ['local', 'core'],
        pathNot: [
          '^packages/doc-bridge/',
          ...npm(
            'unified|remark-parse|remark-gfm|remark-stringify|mdast-util-to-markdown|mdast-util-from-markdown|@types/mdast|parse5',
          ),
          // The types of the mdast tree: a module of @types/mdast alone, which the cruiser leaves unresolved.
          '^mdast$',
        ],
      },
    },
    {
      name: 'browser-link-tier',
      comment:
        'browser-link is the network link to the browser worker (docs/plan/57-browser-tasks.md): its client for core and mcp and the stream gateway of preview build on the contracts of domain alone (the network guard of its tests is test support).',
      severity: 'error',
      from: { path: '^packages/browser-link/' },
      to: {
        path: '^packages/',
        pathNot: [
          '^packages/(domain|browser-link)/',
          '^packages/app-bootstrap/src/testing/',
          TOOLING,
        ],
      },
    },
    {
      name: 'browser-link-npm',
      comment:
        'browser-link speaks HTTP and WebSocket with Node built-ins, ws and zod: no Playwright, database, Redis or S3 client reaches the apps that carry it.',
      severity: 'error',
      from: { path: '^packages/browser-link/src/', pathNot: '\\.test\\.ts$' },
      to: {
        dependencyTypesNot: ['local', 'core'],
        pathNot: ['^packages/(domain|browser-link)/', ...npm('ws|zod|@types/ws')],
      },
    },
    {
      name: 'package-testing-only-in-tests',
      comment:
        'The testing part of a package (sample ids, the network guard, scripted fakes, the sandbox side of a runner in @repo/local-turns/testing) is test support: only tests, the testing modules of the apps and the stand scripts import it.',
      severity: 'error',
      from: {
        path: '^(apps|packages)/',
        pathNot: [
          '\\.test\\.tsx?$',
          '^apps/e2e/',
          '^apps/[^/]+/src/testing/',
          '^apps/[^/]+/scripts/',
          '^packages/[^/]+/src/testing(/|\\.ts$)',
        ],
      },
      to: {
        path: [
          '^packages/(db|turn-keys|snapshots|local-turns)/src/testing\\.ts$',
          '^packages/(app-bootstrap|service-runtime)/src/testing/',
          '^packages/git-providers/src/testing/',
          '^packages/doc-bridge/src/testing/',
        ],
      },
    },
    {
      name: 'git-providers-npm',
      comment:
        'The git adapters speak HTTP with Node built-ins and check answers with zod (docs/plan/84-projects.md, §4.5): no HTTP client, no SDK of a provider.',
      severity: 'error',
      from: { path: '^packages/git-providers/src/', pathNot: '\\.test\\.ts$' },
      to: {
        dependencyTypesNot: ['local', 'core'],
        pathNot: ['^packages/(domain|git-providers)/', ...npm('zod')],
      },
    },
    {
      name: 'web-git-connect-only',
      comment:
        'web calls a provider only to sign in (docs/plan/84-projects.md, §4.3, ПР11): it imports the subpaths ./connect and ./webhooks of git-providers, never the adapters; the transport package trpc imports nothing of it.',
      severity: 'error',
      from: { path: '^apps/web/' },
      to: {
        path: '^packages/git-providers/',
        pathNot: '^packages/git-providers/src/(connect|webhooks)\\.ts$',
      },
    },
    {
      name: 'trpc-no-git-providers',
      comment: 'tRPC procedures reach a provider through core, never themselves (§4.3).',
      severity: 'error',
      from: { path: '^packages/trpc/' },
      to: { path: '^packages/git-providers/' },
    },
    {
      name: 'web-no-role-runtime',
      comment:
        'The web app and the libraries it composes never reach the role runtime or the code the role apps share (plan 55).',
      severity: 'error',
      from: { path: '^(apps/web|packages/(trpc|ui|auth|billing|notifications))/' },
      to: {
        path: '^packages/(app-bootstrap|service-runtime|turn-keys|local-turns|snapshots|browser-link)/',
        reachable: true,
      },
    },
    {
      name: 'runner-app-packages',
      comment:
        'The runner app drives a sandbox VM: the sandbox and agent adapters, the local-turn code, the snapshots and the frame of a process — no database, Redis, Vault or S3 (plan 56).',
      severity: 'error',
      from: { path: '^apps/runner/' },
      to: {
        path: '^packages/',
        pathNot: [
          '^packages/(domain|app-bootstrap|ip-address|observability|agent-drivers|sandbox-providers|local-turns|snapshots)/',
          TOOLING,
        ],
      },
    },
    {
      name: 'runner-minimal-packages',
      comment:
        'The runner app holds no platform credentials: it composes its engine, the sandbox settings and the frame of a process (app-bootstrap), never the runtime of the apps with a database nor the Markdown renderer with React (doc-render), not even transitively — its tests neither (rule 5, spec §19).',
      severity: 'error',
      from: { path: '^(apps/runner|packages/(snapshots|local-turns))/' },
      to: { path: '^packages/(service-runtime|db|doc-render|doc-bridge)/', reachable: true },
    },
    {
      name: 'runner-engine-speaks-the-protocol-only',
      comment:
        'The engine files core’s cross-app tests reach import only domain, observability, @nestjs/common (for its Logger; the rule cannot tell one export from another), the types of zod and each other: never a module, a token or the configuration of the runner app (plan 56, decision 1).',
      severity: 'error',
      from: { path: RUNNER_ENGINE },
      to: {
        dependencyTypesNot: ['core'],
        pathNot: [RUNNER_ENGINE, '^packages/(domain|observability)/', ...npm('@nestjs/common|zod')],
      },
    },
    {
      name: 'runner-engine-takes-only-types-of-zod',
      comment:
        'The engine files read the runner protocol through the schemas of domain: from zod they import only types (the rule above lets zod in, this one keeps a value import of it out).',
      severity: 'error',
      from: { path: RUNNER_ENGINE },
      to: { path: npm('zod'), dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'billing-testing-only-in-tests',
      comment:
        '@repo/billing/testing (fixtures that write rows directly, the scripted shop) is test support: only test files import it, in billing and in every other package. apps/e2e is test code as a whole: its fixtures write the model calls a charged task needs.',
      severity: 'error',
      from: {
        path: '^(apps|packages)/',
        pathNot: ['\\.test\\.tsx?$', '^apps/e2e/', '^packages/billing/src/testing\\.ts$'],
      },
      to: { path: '^packages/billing/src/testing\\.ts$' },
    },
    {
      name: 'trpc-no-ui',
      comment: 'Transport never imports UI.',
      severity: 'error',
      from: { path: '^packages/trpc/' },
      to: { path: '^packages/ui/' },
    },
    {
      name: 'ui-is-pure',
      comment: 'packages/ui imports no other @repo package: data comes in as props.',
      severity: 'error',
      from: { path: '^packages/ui/' },
      to: { path: '^packages/', pathNot: ['^packages/ui/', TOOLING] },
    },
    {
      name: 'packages-no-import-apps',
      comment: 'Library packages never import an app.',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^apps/' },
    },
    {
      name: 'apps-are-isolated',
      comment:
        'Apps talk over the network (HTTP, queues), never by importing each other. The one exception is a test file of core: runner-side.ts gives core’s cross-app tests the runner engine (plan 56, decision 1).',
      severity: 'error',
      from: { path: '^apps/([^/]+)/', pathNot: RUNNER_SIDE },
      to: { path: '^apps/', pathNot: ['^apps/$1/'] },
    },
    {
      name: 'runner-side-reaches-the-engine-only',
      comment:
        'apps/core/src/testing/runner-side.ts reaches in the other apps only the runner engine files that speak the protocol (plan 56, decision 1); core-product-no-testing keeps it out of the product.',
      severity: 'error',
      from: { path: RUNNER_SIDE },
      to: { path: '^apps/', pathNot: ['^apps/core/', RUNNER_ENGINE] },
    },
    {
      name: 'core-no-trpc-ui',
      comment: 'The core app reaches business logic via domain, never via trpc or ui.',
      severity: 'error',
      from: { path: '^apps/core/' },
      to: { path: '^packages/(trpc|ui)/' },
    },
    {
      name: 'llm-no-trpc-ui',
      comment:
        'The llm, mcp, runner, preview and browser apps reach business logic via domain, never via trpc or ui.',
      severity: 'error',
      from: { path: '^apps/(llm|mcp|runner|preview|browser)/' },
      to: { path: '^packages/(trpc|ui)/' },
    },
    {
      name: 'mcp-minimal-packages',
      comment:
        'The mcp app is what the sandboxes reach (rule 5): it composes the database, Vault, the content stores, the browser and the shared content code — no git, sandbox, agent, payments, mail or provider code, not even transitively.',
      severity: 'error',
      from: { path: '^apps/mcp/', pathNot: '\\.test\\.ts$' },
      to: {
        path: '^packages/(git-providers|sandbox-providers|agent-drivers|llm-backends|yookassa|mail|telegram|auth|notifications|billing|local-turns|doc-render|doc-bridge|trpc|ui)/',
        reachable: true,
      },
    },
    {
      name: 'mcp-profiles-apart',
      comment:
        'The web tools of a chat (docs/plan/57-browser-tasks.md, Б20), the web search (spec §20, «Веб-поиск агента»), the page reader (docs/plan/101-harness-reliability.md, К1), the pages of the workspace (docs/plan/69-pages.md, Ст20) and the scheduled tasks (docs/plan/82-scheduled-tasks.md, Зп31) are each its own module of the mcp app: no folder of them imports another (plan 56, §4.3).',
      severity: 'error',
      from: {
        path: '^apps/mcp/src/(web|search|reader|pages|memory|appearance|repo|schedule|vk|mail)/',
        pathNot: '\\.test\\.ts$',
      },
      to: {
        path: '^apps/mcp/src/(web|search|reader|pages|memory|appearance|repo|schedule|vk|mail)/',
        pathNot: '^apps/mcp/src/$1/',
      },
    },
    {
      name: 'mcp-base-no-profiles',
      comment:
        'What the profiles of the mcp app and its web tools build on (access, server, common, config, infra, health, storage, privacy, site-info) imports none of them, only the argument schemas of the profiles’ tools, which the request policy checks.',
      severity: 'error',
      from: {
        path: '^apps/mcp/src/(access|server|common|config|infra|health|storage|privacy|site-info)/',
        pathNot: '\\.test\\.ts$',
      },
      to: {
        path: '^apps/mcp/src/(web|search|reader|pages|memory|repo|schedule|vk|mail)/',
        pathNot:
          '^apps/mcp/src/(search/search-arguments|reader/reader-arguments|pages/pages-arguments|memory/memory-arguments|repo/repo-arguments|schedule/schedule-arguments)\\.ts$',
      },
    },
    {
      name: 'mcp-common-and-arguments-are-leaves',
      comment:
        'The helpers of the mcp app (common) and the argument schemas of its tools import nothing of the app but common: the request policy loads them without a service.',
      severity: 'error',
      from: {
        path: [
          '^apps/mcp/src/common/',
          '^apps/mcp/src/(search/search-arguments|reader/reader-arguments|pages/pages-arguments|memory/memory-arguments|repo/repo-arguments|schedule/schedule-arguments)\\.ts$',
        ],
        pathNot: '\\.test\\.ts$',
      },
      to: { path: '^apps/mcp/src/', pathNot: '^apps/mcp/src/common/' },
    },
    {
      name: 'llm-minimal-packages',
      comment:
        'The llm app is the one process that holds a provider key (rule 1, 2): it composes the database, Vault, the backend registry, the turn keys and the runtime — no storage, git, sandbox, browser, payments, mail or content code, not even transitively.',
      severity: 'error',
      from: { path: '^apps/llm/', pathNot: '\\.test\\.ts$' },
      to: {
        path: '^packages/(storage|git-providers|sandbox-providers|browser-providers|browser-link|agent-drivers|yookassa|mail|telegram|auth|notifications|billing|snapshots|local-turns|doc-render|doc-bridge|vk)/',
        reachable: true,
      },
    },
    {
      name: 'llm-operator-cli-no-nest',
      comment:
        'The operator commands of llm (subscriptions:*) run from their TypeScript sources by type stripping, outside Nest: they reach no Nest module and no @nestjs package, not even transitively, so no decorator enters what Node strips (plan 56 §3, item 11).',
      severity: 'error',
      from: { path: '^apps/llm/src/subscriptions/', pathNot: '\\.test\\.ts$' },
      to: {
        path: ['^apps/llm/src/.+\\.module\\.ts$', ...npm('@nestjs/[^/]+')],
        reachable: true,
      },
    },
    {
      name: 'preview-minimal-packages',
      comment:
        'The preview app serves the iframe of the cabinet from the database and relays the stream of a task’s browser (browser-link): no storage, Vault, git, sandbox, agent, payments, mail or content code, not even transitively.',
      severity: 'error',
      from: { path: '^apps/preview/', pathNot: '\\.test\\.ts$' },
      to: {
        path: '^packages/(storage|vault|git-providers|sandbox-providers|browser-providers|agent-drivers|llm-backends|yookassa|mail|telegram|auth|notifications|billing|snapshots|local-turns|turn-keys|doc-render|doc-bridge|trpc|ui|vk)/',
        reachable: true,
      },
    },
    {
      name: 'pages-request-path',
      comment:
        'A published page (docs/plan/69-pages.md, Ст4) is served to anyone from the database alone: the page server of the preview app reaches domain, db, the address helpers and the Prisma token of service-runtime (its subpath ./tokens), not even transitively — no storage, runtime, observability or app-bootstrap.',
      severity: 'error',
      from: { path: '^apps/preview/src/pages/', pathNot: '\\.test\\.ts$' },
      to: {
        path: '^packages/',
        pathNot: [
          '^packages/(domain|db|ip-address)/',
          '^packages/service-runtime/src/tokens\\.ts$',
          TOOLING,
        ],
        reachable: true,
      },
    },
    {
      name: 'browser-minimal-packages',
      comment:
        'The browser worker (docs/plan/57-browser-tasks.md, Б10) holds the sessions’ Chromium, where the client signs in: it composes the database, the inbox bucket, the containers, the browser and the stacks’ policies — no Vault, git, agent, model, payments, mail or turn code, not even transitively.',
      severity: 'error',
      from: { path: '^apps/browser/', pathNot: '\\.test\\.ts$' },
      to: {
        path: '^packages/(vault|git-providers|agent-drivers|llm-backends|snapshots|yookassa|mail|telegram|auth|notifications|billing|local-turns|turn-keys|browser-link|doc-render|doc-bridge|trpc|ui|vk)/',
        reachable: true,
      },
    },
    {
      name: 'browser-npm',
      comment:
        'The browser worker’s own code imports Nest, express types, ws, zod and the Prometheus client besides its packages: Playwright and Docker come only through their adapters.',
      severity: 'error',
      from: {
        path: '^apps/browser/src/',
        pathNot: ['\\.test\\.ts$', '^apps/browser/src/testing/'],
      },
      to: {
        dependencyTypesNot: ['local', 'core'],
        pathNot: [
          '^packages/(domain|app-bootstrap|service-runtime|db|observability|browser-providers|sandbox-providers|storage|ip-address)/',
          ...npm(
            '@nestjs/[^/]+|express|@types/express|reflect-metadata|rxjs|ws|@types/ws|zod|@prometheus-io/client',
          ),
        ],
      },
    },
    {
      name: 'core-product-no-testing',
      comment:
        'src/testing of an app holds the fakes and the sample ids of tests and stands: no product module imports it.',
      severity: 'error',
      from: {
        path: '^apps/(core|llm|mcp|runner|preview|browser)/src/',
        pathNot: ['\\.test\\.ts$', '^apps/[^/]+/src/testing/'],
      },
      to: { path: '^apps/(core|llm|mcp|runner|preview|browser)/src/testing/' },
    },
    {
      name: 'runner-no-platform-access',
      comment:
        'The runner role and the local executor it drives never reach PostgreSQL, Redis, Vault, S3, the payment shop, the browser worker or core’s runner API, not even transitively: a sandbox VM holds no platform credentials (spec §8, §19).',
      severity: 'error',
      from: {
        path: '^(apps/runner/|packages/(snapshots|local-turns)/)',
        pathNot: '\\.test\\.ts$',
      },
      to: {
        path: [
          '^packages/(db|vault|storage|llm-backends|yookassa|billing|browser-link)/',
          '^apps/core/src/runner-api/',
          ...npm('ioredis|bullmq|@prisma/[^/]+|@aws-sdk/[^/]+'),
        ],
        reachable: true,
      },
    },
    {
      name: 'git-worker-no-platform-access',
      comment:
        'The git worker runs git and gitleaks over the repositories of clients (docs/plan/84-projects.md, ПР33): it reaches no database, Redis, Vault, S3, provider adapter or Nest module of core, not even transitively — a hostile pack that breaks git finds no key of the platform there.',
      severity: 'error',
      from: { path: '^apps/core/src/git-worker/', pathNot: '\\.test\\.ts$' },
      to: {
        path: [
          '^packages/(db|vault|storage|service-runtime|git-providers|llm-backends|yookassa|billing|browser-link|turn-keys|snapshots|local-turns|observability)/',
          '^apps/core/src/(?!git-worker/)',
          ...npm('ioredis|bullmq|@prisma/[^/]+|@aws-sdk/[^/]+|@nestjs/core|@nestjs/bullmq'),
        ],
        reachable: true,
      },
    },
    {
      name: 'core-runs-no-git',
      comment:
        'Core runs no git or gitleaks itself (docs/plan/84-projects.md, 84.15а): of the git worker it takes only the protocol, the variables and the size of a directory; the process runner, the supervisor and the server are the worker’s alone.',
      severity: 'error',
      from: { path: '^apps/core/src/(?!git-worker/)', pathNot: '\\.test\\.ts$' },
      to: { path: '^apps/core/src/git-worker/(?!(protocol|config|disk)\\.ts$)' },
    },
    {
      name: 'web-no-sandbox',
      comment:
        'Only the core and llm apps run agents, sandboxes, browsers and subscription backends.',
      severity: 'error',
      from: { path: '^apps/web/' },
      to: {
        path: '^packages/(sandbox-providers|browser-providers|agent-drivers|llm-backends)/',
        reachable: true,
      },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // Anchored to our own apps and packages, so dist/ inside node_modules stays visible.
    exclude: {
      path: '^(apps|packages)/[^/]+/(\\.next|dist|coverage|\\.turbo|\\.vitest|src/generated)/',
    },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.mts', '.js', '.mjs', '.cjs', '.json'],
    },
  },
}
