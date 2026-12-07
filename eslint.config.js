// The config of every workspace that has none of its own: ESLint looks for it upwards from the
// file it lints. apps/web, apps/e2e, packages/ui, packages/domain and packages/eslint-config
// keep theirs. By its path, so the root needs no dependency of its own.
export { config as default } from './packages/eslint-config/base.js'
