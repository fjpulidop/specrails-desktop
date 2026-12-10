import { toast } from 'sonner'
import i18n from '../../../lib/i18n'
import { API_ORIGIN } from '../../../lib/origin'
import { notifyError } from '../../../lib/notify-error'

/**
 * "Integrate locally" refused because the base moved, since the change was verified, in files it changes too (409
 * `merge_local_blocked` / `base_moved`): says so and offers the two ways on, updating the delivery
 * from its base (which verifies it again) or integrating it as it is.
 */
export function offerBaseMoved(input: { projectId: string; prDeliveryId: string; base: string; mergeAsIs: () => void }): void {
  const t = (key: string) => i18n.t(`baseMoved.${key}`, { ns: 'common', base: input.base })
  toast.warning(t('title'), {
    id: `base-moved:${input.prDeliveryId}`,
    description: t('description'),
    duration: Infinity,
    closeButton: true,
    action: { label: t('update'), onClick: () => { void refreshOnBase(input.projectId, input.prDeliveryId) } },
    cancel: { label: t('asIs'), onClick: input.mergeAsIs },
  })
}

async function refreshOnBase(projectId: string, prDeliveryId: string): Promise<void> {
  const failed = (detail?: string) => notifyError(i18n.t('baseMoved.updateFailed', { ns: 'common' }), { detail })
  try {
    const res = await fetch(`${API_ORIGIN}/api/projects/${projectId}/pr-deliveries/${encodeURIComponent(prDeliveryId)}/refresh-on-base`, { method: 'POST' })
    if (res.ok) return
    const body = await res.json().catch(() => null) as { detail?: string; error?: string } | null
    failed(body?.detail ?? body?.error ?? `HTTP ${res.status}`)
  } catch (error) { failed(error instanceof Error ? error.message : undefined) }
}
