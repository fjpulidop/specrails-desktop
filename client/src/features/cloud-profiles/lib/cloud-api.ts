// What a person can ask of the cloud. Every answer brings the whole view, which goes to the
// store; every refusal is a `CloudError` whose code has its words in `errors.<code>`.

import { ApiResponseError, requestJson } from '../../../lib/api-response'
import { API_ORIGIN } from '../../../lib/origin'
import { cloudStore } from './cloud-store'
import type { Buildable, CloudErrorCode, ComesWithMission, MissingView, MissionAsk, NoticeEnd, OpeningPlan, OrderRequest, OrderView, SentThere } from './types'

export class CloudError extends Error {
  /** `unreachable`: Specrails itself did not answer. `detail`: the server's own words, in English. `details`: who or which, for the refusals of what is built (`ownershipWords`). `comes`: what would come with that mission, when the person was not told of all of it. */
  constructor(readonly code: CloudErrorCode | 'unreachable', readonly detail = '', readonly details: readonly string[] = [], readonly comes: readonly ComesWithMission[] | null = null) { super(detail || code); this.name = 'CloudError' }
}

async function ask<Answer extends object = object>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body: object = {}): Promise<Answer> {
  try {
    const answer = await requestJson<Answer & { cloud?: unknown }>(`${API_ORIGIN}/api/cloud${path}`, method === 'GET' ? {} : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    cloudStore.apply(answer.cloud)
    return answer
  } catch (error) {
    const said = error instanceof ApiResponseError ? error.body as { error?: unknown; detail?: unknown; details?: unknown; comes?: ComesWithMission[] } | null | undefined : null
    if (typeof said?.error === 'string') throw new CloudError(said.error as CloudErrorCode, typeof said.detail === 'string' ? said.detail : '', Array.isArray(said.details) ? said.details.map(String) : [], said.comes)
    throw new CloudError('unreachable', error instanceof Error ? error.message : String(error))
  }
}
const at = encodeURIComponent

export const cloudApi = {
  updateNow: () => ask('POST', '/sync'),
  setActive: (active: string) => ask('PUT', '/active', { active }),
  signIn: () => ask<{ url: string }>('POST', '/sign-in'),
  signOut: (force = false) => ask('POST', '/sign-out', force ? { force } : {}),
  /** Everything the cloud has of the person, for every computer and phone. `account`: its name, as they typed it. `without`: what they were told that this computer does not have; with more than that it is refused, and the refusal says what (`details`). */
  deleteAccount: (account: string, without: readonly string[]) => ask('DELETE', '/account', { account, without }),
  /** On the computer that waits: these are the letters the other one shows. */
  confirmLetters: (computerId: string, letters: string) => ask('POST', `/approvers/${at(computerId)}/confirm`, { letters }),
  /** On the one that lets it in. */
  letIn: (computerId: string, letters: string) => ask('POST', `/computers/${at(computerId)}/approve`, { letters }),
  /** Of one that is in already: these are the letters both show. */
  compare: (computerId: string, letters: string) => ask('POST', `/computers/${at(computerId)}/compare`, { letters }),
  renameComputer: (id: string, name: string) => ask('PATCH', `/computers/${at(id)}`, { name }),
  removeComputer: (id: string) => ask('DELETE', `/computers/${at(id)}`),
  /** Other keys for every profile, or for one that waits for keys this computer was not given. */
  changeKeys: (profileId?: string) => ask('POST', profileId ? `/profiles/${at(profileId)}/keys` : '/keys'),
  /** Of what was written with earlier keys and never got here. */
  goOnWithout: (profileId: string) => ask('POST', `/profiles/${at(profileId)}/go-on`),
  /** What this computer has takes the place of what does not open. */
  writeOver: (profileId: string) => ask('POST', `/profiles/${at(profileId)}/write-over`),
  createRecoveryCode: () => ask<{ code: string }>('POST', '/recovery'),
  /** The person has it. Until this is said there is no code, and asking for one gives the same. */
  recoveryCodeKept: (code: string) => ask('POST', '/recovery/kept', { code }),
  useRecoveryCode: (code: string) => ask('POST', '/recovery/use', { code }),
  createProfile: (name: string) => ask<{ id: string }>('POST', '/profiles', { name }),
  renameProfile: (id: string, name: string) => ask('PATCH', `/profiles/${at(id)}`, { name }),
  deleteProfile: (id: string) => ask('DELETE', `/profiles/${at(id)}`),
  /** What opening it whole would do. Nothing is done. */
  planOpening: (id: string, folder: string) => ask<{ plan: OpeningPlan }>('POST', `/profiles/${at(id)}/open/plan`, { folder }),
  /** Answers at once: how it goes is in the view. Asked again, it goes on with what is left. */
  openProfile: (id: string, folder: string) => ask('POST', `/profiles/${at(id)}/open`, { folder }),
  /** Nothing more of it is opened after the one it is with. */
  closeOpening: (id: string) => ask('POST', `/profiles/${at(id)}/open/close`),
  /** What this computer lacks for its projects. `again`: without what the app remembers of a moment ago. */
  missing: (id: string, again: boolean) => ask<{ missing: MissingView }>('GET', `/profiles/${at(id)}/missing${again ? '?again=1' : ''}`),
  shareProject: (projectId: string, profileId: string) => ask('POST', '/projects', { projectId, profileId }),
  /** Opens here a project of the cloud: one this computer has, a folder that has it, or a new copy. */
  openProject: (id: string, from: { projectId: string } | { path: string } | { destination: string }) => ask<{ projectId: string }>('POST', `/projects/${at(id)}/open`, from),
  leaveProject: (id: string) => ask('POST', `/projects/${at(id)}/leave`),
  removeProject: (id: string) => ask('DELETE', `/projects/${at(id)}`),
  settleConflict: (id: string, keep: 'in-force' | 'other') => ask('POST', `/conflicts/${at(id)}`, { keep }),
  takeOver: (projectId: string, item: Buildable) => ask('POST', '/takeover', { projectId, item }),
  /** What going on with it would bring besides it. Nothing is done, and it needs no connection. */
  comesWithMission: (id: string) => ask<{ comes: ComesWithMission[] }>('GET', `/missions/${at(id)}/continue`),
  /** Whether this computer does what is asked from that one, or from that phone. */
  acceptOrders: (id: string, accept: boolean) => ask('PUT', `/computers/${at(id)}/orders`, { accept }),
  /** Whether this computer tells that phone things while its app is closed. The phone has a switch of its own, in its app. */
  sendNotices: (id: string, send: boolean) => ask('PUT', `/computers/${at(id)}/notices`, { send }),
  /** One now. How it went is in the view too. */
  testNotice: (id: string) => ask<{ how: NoticeEnd }>('POST', `/computers/${at(id)}/notices/test`),
  sendOrder: (order: OrderRequest) => ask<{ order: OrderView }>('POST', '/orders', order),
  /** One of them, however long ago it ended. */
  order: (id: string) => ask<{ order: OrderView }>('GET', `/orders/${at(id)}`),
  cancelOrder: (id: string) => ask<{ order: OrderView }>('POST', `/orders/${at(id)}/cancel`),
  /** What was asked in both directions, newest first. `before`: the `next` of the page before. */
  orders: (before?: string) => ask<{ orders: OrderView[]; next: string | null }>('GET', `/orders${before ? `?before=${at(before)}` : ''}`),
  /** What the agent of a mission that another computer has asks, and the last thing that was said in it, as it is known here. */
  missionAsks: (id: string) => ask<{ asks: MissionAsk[]; last: string | null }>('GET', `/missions/${at(id)}/asks`),
  /** This computer goes on with a mission that another one has, and with what it builds. `told`: what the person was told that comes; with more than that it is refused, and the refusal says what (`comes`). */
  /** A mission that begins on another computer, and one that goes on there. Both wait for that computer to answer. */
  startMissionThere: (mission: { to: string; projectId: string; text: string; provider?: string; model?: string; effort?: string }) => ask<SentThere>('POST', '/missions/start', mission),
  sendMissionThere: (id: string, there: { to: string; projectId: string; confirm?: string }) => ask<SentThere>('POST', `/missions/${at(id)}/send-to`, there),
  continueMission: (id: string, told: readonly ComesWithMission[]) => ask('POST', `/missions/${at(id)}/continue`, { told: told.map(({ spec, chain }) => ({ spec, chain: chain?.id })) }),
}
