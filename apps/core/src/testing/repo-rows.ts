import { randomUUID } from 'node:crypto'

import { uuidv7, type Prisma, type PrismaClient } from '@repo/db'

/**
 * A project with a connected GitLab repository of its author and a chat in it, as the suites of
 * the `git` queue find them: the user with a workspace of his own, the connection with its
 * credential, the repository open for writing with a ready mirror and the chat waiting for the
 * client. The user is noted in `users` as soon as he is written, for the suite to remove.
 */
export async function gitlabRepoRows(
  db: PrismaClient,
  host: string,
  users: string[],
  repository: Partial<Prisma.ProjectRepositoryUncheckedCreateInput> = {},
) {
  const user = await db.user.create({
    data: { name: 'Synthetic', email: `${randomUUID()}@example.test` },
  })
  users.push(user.id)
  const ws = await db.workspace.create({
    data: { name: 'Synthetic', dataClass: 'synthetic', createdById: user.id },
  })
  await db.member.create({ data: { workspaceId: ws.id, userId: user.id, role: 'owner' } })
  const project = await db.project.create({
    data: { id: uuidv7(), workspaceId: ws.id, createdById: user.id, name: 'Колос' },
  })
  const connectionId = randomUUID()
  const ref = await db.credentialRef.create({
    data: {
      workspaceId: ws.id,
      kind: 'git_connection',
      vaultPath: `kv/workspaces/${ws.id}/git/${connectionId}`,
    },
  })
  await db.gitConnection.create({
    data: {
      id: connectionId,
      workspaceId: ws.id,
      createdById: user.id,
      kind: 'gitlab_token',
      host,
      accountLogin: 'kolos',
      accountId: '11',
      credentialRefId: ref.id,
      state: 'ok',
    },
  })
  const projectRepositoryId = randomUUID()
  await db.projectRepository.create({
    data: {
      id: projectRepositoryId,
      projectId: project.id,
      workspaceId: ws.id,
      connectionId,
      provider: 'gitlab',
      host,
      providerRepoId: '42',
      path: 'kolos/site',
      webUrl: `https://${host}/kolos/site`,
      defaultBranch: 'main',
      mode: 'write',
      mirrorState: 'ready',
      ...repository,
    },
  })
  const task = await db.task.create({
    data: {
      id: uuidv7(),
      workspaceId: ws.id,
      projectId: project.id,
      createdById: user.id,
      status: 'awaiting_user',
      title: 'Новое меню',
    },
  })
  return { user, ws, project, projectRepositoryId, task }
}

/** Removes what the suites of the `git` queue wrote for a user, the user last. */
export async function removeRepoRows(db: PrismaClient, userId: string): Promise<void> {
  const workspaces = { workspace: { createdById: userId } }
  await db.repoAction.deleteMany({ where: { createdById: userId } })
  await db.taskEvent.deleteMany({ where: { task: workspaces } })
  await db.taskTurn.deleteMany({ where: { task: workspaces } })
  await db.task.deleteMany({ where: workspaces })
  await db.projectRepository.deleteMany({ where: workspaces })
  await db.project.deleteMany({ where: workspaces })
  await db.gitConnection.deleteMany({ where: { createdById: userId } })
  await db.credentialRef.deleteMany({ where: workspaces })
  await db.workspaceEnvVar.deleteMany({ where: workspaces })
  await db.workspace.deleteMany({ where: { createdById: userId } })
  await db.user.deleteMany({ where: { id: userId } })
}
