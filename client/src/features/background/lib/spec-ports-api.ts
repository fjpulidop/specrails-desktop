import { API_ORIGIN } from '../../../lib/origin'
import { requestJson } from '../../../lib/api-response'

/** The Spec a checkout belongs to (labels only). */
interface PortSpec {
  projectId: string
  projectName: string
  specId: number
  branch: string
}

/** How the owner was established: the listener's working folder, its command line, or neither. */
type PortAttributionConfidence = 'cwd' | 'command' | 'none'

export interface SpecPort {
  port: number
  host: string
  pid: number | null
  command: string | null
  cwd: string | null
  confidence: PortAttributionConfidence
  /** The port sits in a checkout's assigned block but belongs to another process. */
  squatting: boolean
  worktreePath: string | null
  assigned: { start: number; end: number } | null
  spec: PortSpec | null
}

/** `GET /api/resources/ports`: listening ports of the Specs' checkouts and the blocks they were assigned. */
export interface SpecPortsSnapshot {
  supported: boolean
  scannedAt: number
  ports: SpecPort[]
  leases: Array<{ worktreePath: string; start: number; end: number; spec: PortSpec | null }>
}

export async function getSpecPorts(signal?: AbortSignal): Promise<SpecPortsSnapshot> {
  const body = await requestJson<SpecPortsSnapshot | null>(`${API_ORIGIN}/api/resources/ports`, { signal })
  if (!body || !Array.isArray(body.ports) || !Array.isArray(body.leases)) throw new Error('Invalid ports snapshot')
  return body
}
