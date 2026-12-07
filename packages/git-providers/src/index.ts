// Git provider adapters (docs/plan/84-projects.md, ПР11, §4.5). Sign-in lives in ./connect.
export { coreGitAppsFromEnv, type GitAppsConfig, type GithubAppCoreCredentials } from './config.ts'
export { createGitProvider, gitProviderCiPaths } from './create-git-provider.ts'
export { createGitlabProvider } from './gitlab.ts'
export { createGithubProvider } from './github.ts'
export { createGitTransport, type GitSend } from './transport.ts'
