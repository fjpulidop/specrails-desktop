import type { Scene } from '../scene'
import { analyticsScene } from './analytics'
import { cloudScene } from './cloud'
import { companionScene } from './companion'
import { SCENE_IDS, type SceneId } from './ids'
import { dayScene, deliverScene, ideaScene, intentScene } from './intent'
import { mcpScene } from './mcp'
import { nightScene } from './night'
import { pluginsScene } from './plugins'
import { projectsScene } from './projects'
import { launchScene, railsScene } from './rails'

const SCENES: Record<SceneId, (language: string) => Scene> = {
  intent: intentScene, idea: ideaScene, day: dayScene, deliver: deliverScene, rails: railsScene, launch: launchScene, plugins: pluginsScene, projects: projectsScene, analytics: analyticsScene, mcp: mcpScene, companion: companionScene, cloud: cloudScene, night: nightScene,
}
const isScene = (id: string | null): id is SceneId => SCENE_IDS.some(known => known === id)

/** The scene asked for, or the first one. */
export const sceneFor = (id: string | null, language: string): Scene => SCENES[isScene(id) ? id : SCENE_IDS[0]](language)
export const sceneIds = (): string[] => [...SCENE_IDS]
