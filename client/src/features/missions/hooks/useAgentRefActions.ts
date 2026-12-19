import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { API_ORIGIN } from '../../../lib/origin'
import { useTicketDetailModal } from '../../specs/context/TicketDetailModalContext'
import type { AgentRefTarget } from '../lib/agent-refs'
import { openExternalUrl } from '../../../lib/tauri-shell'

async function fetchPullRequestUrl(projectId: string, prNumber: number): Promise<string | null> {
  const res = await fetch(`${API_ORIGIN}/api/projects/${projectId}/git/pull-requests/${prNumber}`)
  if (!res.ok) return null
  const body = (await res.json()) as { url?: unknown }
  return typeof body.url === 'string' && body.url ? body.url : null
}

/**
 * Click layer for agent-chat reference chips. Lazy verification on click
 * (linkify is pattern-only: no per-message fetches): the ref is fetched from
 * its OWNING project (`API_ORIGIN`, never `getApiBase()`: the conversation's
 * pinned project may differ from the active one); a miss shows a subtle "not
 * found" toast instead of a dead modal.
 *
 * - Specs → `openTicketDetailInProject` (the Spec's document; switches the
 *   active project first when the pin differs, see the provider).
 * - Pull requests → open their captured URL externally, or resolve a bare
 *   `PR #N` against the owning project's GitHub repo before opening it.
 */
export function useAgentRefActions() {
  const { t } = useTranslation('agent')
  const { openTicketDetailInProject } = useTicketDetailModal()

  const openRef = useCallback(
    async (projectId: string, ref: AgentRefTarget): Promise<void> => {
      try {
        if (ref.kind === 'ticket') {
          const res = await fetch(`${API_ORIGIN}/api/projects/${projectId}/tickets/${ref.ticketId}`)
          if (!res.ok) {
            toast.info(t('refs.ticketNotFound', { id: ref.ticketId }))
            return
          }
          openTicketDetailInProject(projectId, ref.ticketId)
          return
        }
        const prUrl = ref.prUrl ?? await fetchPullRequestUrl(projectId, ref.prNumber)
        if (!prUrl) {
          toast.info(t('refs.pullRequestNotFound', { id: ref.prNumber }))
          return
        }
        await openExternalUrl(prUrl)
      } catch {
        toast.info(t('refs.lookupFailed'))
      }
    },
    [openTicketDetailInProject, t],
  )

  return { openRef }
}
