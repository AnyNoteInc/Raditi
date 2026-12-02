import { finishGitlabSignIn } from '@/server/git-sign-in'
import { gitSignInDependencies } from '@/server/git-sign-in-runtime'
import { withRouteMetrics } from '@/server/request-metrics'

export const runtime = 'nodejs'

/** The return of the client from gitlab.com (docs/plan/84-projects.md, ПР10, slice 84.17). */
function get(request: Request) {
  return finishGitlabSignIn(request, gitSignInDependencies)
}

export const GET = withRouteMetrics('/api/git/gitlab/callback', get)
