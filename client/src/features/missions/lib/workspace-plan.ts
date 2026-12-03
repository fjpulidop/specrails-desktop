// ─── Workspace plans (```workspace-plan, mission-workspace-plan) ─────────────
// The agent proposes the project and repositories some work needs; the card
// asks the server what approving would do (preview) and sets it up (apply).
// The server reads the plan back from the stored message and validates it:
// the client only sends the person's choices.

import { API_ORIGIN } from '../../../lib/origin'

export const WORKSPACE_PLAN_TAG = 'workspace-plan'

export type WorkspaceRepositoryAction =
  | { kind: 'already_member'; path: string; repositoryId: string }
  | { kind: 'registered'; path: string }
  | { kind: 'existing_clone'; path: string }
  | { kind: 'clone'; destination: string }
  | { kind: 'new_repository'; destination: string }
  | { kind: 'local_folder'; path: string }
  | { kind: 'blocked'; reason: string; message: string }

export interface WorkspacePreviewRepository {
  index: number
  name: string
  url: string | null
  path: string | null
  /** A brand-new repository the app creates. */
  create: boolean
  why: string | null
  destination: string | null
  action: WorkspaceRepositoryAction
  selected: boolean
}

export interface WorkspacePreview {
  project: { mode: 'create'; name: string } | { mode: 'extend'; projectId: string; name: string | null }
  repositories: WorkspacePreviewRepository[]
  specId: number | null
  cloneRoot: string
  canApply: boolean
}

export interface WorkspaceApplied {
  projectId: string
  projectName: string
  created: boolean
  repositories: Array<{ index: number; name: string; path: string; repositoryId: string; action: WorkspaceRepositoryAction['kind'] }>
  specId: number | null
}

export interface WorkspaceChoices {
  include: number[]
  destinations: Record<string, string>
  projectName?: string
}

export class WorkspacePlanRequestError extends Error {
  constructor(readonly code: string, message: string, readonly status: number) {
    super(message)
  }
}

/** Whether a fenced body looks like a plan at all (the server owns the real validation). */
export function looksLikeWorkspacePlan(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false
  const value = payload as Record<string, unknown>
  return !!value.project && typeof value.project === 'object' && Array.isArray(value.repositories) && value.repositories.length > 0
}

async function post<T>(conversationId: string, messageId: string, action: 'preview' | 'apply', body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${API_ORIGIN}/api/agent/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/workspace-plan/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => null) as Record<string, unknown> | null
  if (!res.ok) {
    throw new WorkspacePlanRequestError(
      typeof data?.error === 'string' ? data.error : 'request_failed',
      typeof data?.message === 'string' ? data.message : `HTTP ${res.status}`,
      res.status,
    )
  }
  return data as T
}

export function previewWorkspacePlan(conversationId: string, messageId: string, proposalIndex: number, choices?: WorkspaceChoices): Promise<{ reason: string | null; decided: boolean; preview: WorkspacePreview }> {
  return post(conversationId, messageId, 'preview', { proposalIndex, ...(choices ?? {}) })
}

export async function applyWorkspacePlan(conversationId: string, messageId: string, proposalIndex: number, choices: WorkspaceChoices, cloneIds: Record<string, string>): Promise<WorkspaceApplied> {
  const data = await post<{ applied: WorkspaceApplied }>(conversationId, messageId, 'apply', { proposalIndex, ...choices, cloneIds })
  return data.applied
}

/** A clone id the server accepts for `repository.clone_progress` frames. */
export function newCloneId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `clone-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}
