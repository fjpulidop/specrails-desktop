import { getActiveProjectId } from '../../../lib/api'
import { BuiltElsewhereMark } from '../../cloud-profiles/components/BuiltElsewhere'
import { useSpecTurnElsewhere } from '../hooks/useBuiltElsewhere'
import { useSpecSummaries } from '../hooks/useSpecSummaries'

/** "Being built on X" on a card, with how far it is in its plan, or only "On X" when nothing of it goes on. `projectId` omitted: the project the app is showing. Nothing for a Spec of this computer. */
export function SpecElsewhereMark({ projectId, specId, narrow, className }: { projectId?: string | null; specId: number; narrow?: string; className?: string }) {
  const project = projectId === undefined ? getActiveProjectId() : projectId, state = useSpecSummaries(project).get(specId)?.state
  return <BuiltElsewhereMark build={useSpecTurnElsewhere(project, specId)} atRest={state !== undefined && state !== 'building'} step narrow={narrow} className={className} />
}
