import { API_ORIGIN } from '../../../lib/origin'

/**
 * A phone paired directly with this computer, with a QR or a code. It is another way in than the account of the cloud
 * profiles: neither knows of the other, so removing the phone from one leaves it in the other.
 */
export interface PairedPhone {
  id: string
  name: string
  platform: 'ios' | 'android' | 'web'
  createdAt: string
  lastSeenAt: string | null
  revoked: boolean
  allowedProjects?: string[] | null
}

const LIST_TIMEOUT_MS = 8_000

async function answerOf(path: string, init?: RequestInit): Promise<unknown> {
  const answer = await fetch(`${API_ORIGIN}/api/mobile${path}`, init)
  if (!answer.ok) throw new Error(`HTTP ${answer.status}`)
  return answer.json()
}

/** The ones that can still come in. Rejects when that is not known, also when it takes too long: nobody may take it for none. */
export async function pairedPhones(): Promise<PairedPhone[]> {
  const { devices } = await answerOf('/devices', { signal: AbortSignal.timeout(LIST_TIMEOUT_MS) }) as { devices?: PairedPhone[] }
  if (!Array.isArray(devices)) throw new Error('No list of paired phones')
  return devices.filter((phone) => !phone.revoked)
}

/** Its pairing ends at once, also if it is connected now. */
export async function unpairPhone(id: string): Promise<void> {
  await answerOf(`/devices/${encodeURIComponent(id)}`, { method: 'DELETE' })
}
