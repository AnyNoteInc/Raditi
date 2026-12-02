import { startGithubSignIn } from '@/server/github-sign-in'
import { githubSignInDependencies } from '@/server/git-sign-in-runtime'
import { withRouteMetrics } from '@/server/request-metrics'

export const runtime = 'nodejs'

/** The start of the connection of the GitHub App (docs/plan/84-projects.md, ПР10, slice 84.25). */
function get(request: Request) {
  return startGithubSignIn(request, githubSignInDependencies)
}

export const GET = withRouteMetrics('/api/git/github/start', get)
