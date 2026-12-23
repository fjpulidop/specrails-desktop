// What a person can ask of the cloud. Every answer brings the whole view, which goes to the
// store; every refusal is a `CloudError` whose code has its words in `errors.<code>`.

import { ApiResponseError, requestJson } from '../../../lib/api-response'
import { API_ORIGIN } from '../../../lib/origin'
import { cloudStore } from './cloud-store'
import type { Buildable, CloudErrorCode } from './types'

export class CloudError extends Error {
  /** `unreachable`: Specrails itself did not answer. `detail`: the server's own words, in English. `details`: who or which, for the refusals of what is built (`ownershipWords`). */
  constructor(readonly code: CloudErrorCode | 'unreachable', readonly detail = '', readonly details: readonly string[] = []) { super(detail || code); this.name = 'CloudError' }
}

async function ask<Answer extends object = object>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body: object = {}): Promise<Answer> {
  try {
    const answer = await requestJson<Answer & { cloud?: unknown }>(`${API_ORIGIN}/api/cloud${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    cloudStore.apply(answer.cloud)
    return answer
  } catch (error) {
    const said = error instanceof ApiResponseError ? error.body as { error?: unknown; detail?: unknown; details?: unknown } | null | undefined : null
    if (typeof said?.error === 'string') throw new CloudError(said.error as CloudErrorCode, typeof said.detail === 'string' ? said.detail : '', Array.isArray(said.details) ? said.details.map(String) : [])
    throw new CloudError('unreachable', error instanceof Error ? error.message : String(error))
  }
}
const at = encodeURIComponent

export const cloudApi = {
  updateNow: () => ask('POST', '/sync'),
  setActive: (active: string) => ask('PUT', '/active', { active }),
  signIn: () => ask<{ url: string }>('POST', '/sign-in'),
  signOut: (force = false) => ask('POST', '/sign-out', force ? { force } : {}),
  /** On the computer that waits: these are the letters the other one shows. */
  confirmLetters: (computerId: string, letters: string) => ask('POST', `/approvers/${at(computerId)}/confirm`, { letters }),
  /** On the one that lets it in. */
  letIn: (computerId: string, letters: string) => ask('POST', `/computers/${at(computerId)}/approve`, { letters }),
  renameComputer: (id: string, name: string) => ask('PATCH', `/computers/${at(id)}`, { name }),
  removeComputer: (id: string) => ask('DELETE', `/computers/${at(id)}`),
  createRecoveryCode: () => ask<{ code: string }>('POST', '/recovery'),
  /** The person has it. Until this is said there is no code, and asking for one gives the same. */
  recoveryCodeKept: (code: string) => ask('POST', '/recovery/kept', { code }),
  useRecoveryCode: (code: string) => ask('POST', '/recovery/use', { code }),
  createProfile: (name: string) => ask<{ id: string }>('POST', '/profiles', { name }),
  renameProfile: (id: string, name: string) => ask('PATCH', `/profiles/${at(id)}`, { name }),
  deleteProfile: (id: string) => ask('DELETE', `/profiles/${at(id)}`),
  shareProject: (projectId: string, profileId: string) => ask('POST', '/projects', { projectId, profileId }),
  /** Opens here a project of the cloud: one this computer has, a folder that has it, or a new copy. */
  openProject: (id: string, from: { projectId: string } | { path: string } | { destination: string }) => ask<{ projectId: string }>('POST', `/projects/${at(id)}/open`, from),
  leaveProject: (id: string) => ask('POST', `/projects/${at(id)}/leave`),
  removeProject: (id: string) => ask('DELETE', `/projects/${at(id)}`),
  settleConflict: (id: string, keep: 'in-force' | 'other') => ask('POST', `/conflicts/${at(id)}`, { keep }),
  takeOver: (projectId: string, item: Buildable) => ask('POST', '/takeover', { projectId, item }),
  /** This computer goes on with a mission that another one has, and with what it builds. */
  continueMission: (id: string) => ask('POST', `/missions/${at(id)}/continue`),
}
