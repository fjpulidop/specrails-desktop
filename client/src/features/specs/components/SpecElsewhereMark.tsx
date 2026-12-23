import { getActiveProjectId } from '../../../lib/api'
import { BuiltElsewhereMark } from '../../cloud-profiles/components/BuiltElsewhere'
import { useSpecBuiltElsewhere } from '../hooks/useBuiltElsewhere'

/** "Being built on X" on a card. `projectId` omitted: the project the app is showing. Nothing for a Spec of this computer. */
export function SpecElsewhereMark({ projectId, specId, narrow, className }: { projectId?: string | null; specId: number; narrow?: string; className?: string }) {
  return <BuiltElsewhereMark build={useSpecBuiltElsewhere(projectId === undefined ? getActiveProjectId() : projectId, specId)} narrow={narrow} className={className} />
}
