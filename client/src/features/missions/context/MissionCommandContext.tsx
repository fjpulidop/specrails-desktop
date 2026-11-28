// The mission a rendered reply belongs to, for its Run buttons (server/project-router-terminals.ts opens the
// terminal where the mission works). Null outside a mission or for a mission without a project.
import { createContext, useContext, type ReactNode } from 'react'

export interface MissionCommandTarget { projectId: string; conversationId: string }

const MissionCommandContext = createContext<MissionCommandTarget | null>(null)

export function MissionCommandProvider({ target, children }: { target: MissionCommandTarget | null; children: ReactNode }) {
  return <MissionCommandContext.Provider value={target}>{children}</MissionCommandContext.Provider>
}

export function useMissionCommandTarget(): MissionCommandTarget | null {
  return useContext(MissionCommandContext)
}
