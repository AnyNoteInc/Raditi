import 'server-only'

import { getSessionFromHeaders } from '@repo/auth'
import type { ObjectStorage } from '@repo/domain'
import { createS3ObjectStorage } from '@repo/storage'
import { createCaller, createContext } from '@repo/trpc'

import { env } from '@/env'

import { chatServices } from './chat-services'

/** What a route of the cabinet asks of every request: the session and the required consents. */
export const cabinetAccess = {
  getSession: getSessionFromHeaders,
  async hasRequiredConsents(headers: Headers): Promise<boolean> {
    // The same answer the cabinet layout uses (lib/access.ts).
    const consents = await createCaller(await createContext({ headers })).consent.list()
    return consents.every((consent) => !consent.required || consent.accepted)
  },
}

/** The same for a route that changes something: with the origin its request must come from. */
export const cabinetMutation = { ...cabinetAccess, appOrigin: () => env.web().appUrl }

/** The storage of the dialogs: where they are not set up nothing could have announced a file. */
export function chatStorage(): ObjectStorage {
  const chat = chatServices()
  if (chat === null) throw new Error('Dialogs are unavailable: their settings do not parse')
  return chat.storage()
}

let storage: ObjectStorage | undefined

/** The storage of what belongs to an account, not to a dialog: avatars, pictures of the look. */
export const accountStorage = (): ObjectStorage =>
  (storage ??= createS3ObjectStorage(env.storage()))
