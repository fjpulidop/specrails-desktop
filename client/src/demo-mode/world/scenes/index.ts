import type { Scene } from '../scene'
import { analyticsScene } from './analytics'
import { companionScene } from './companion'
import { dayScene, deliverScene, ideaScene, intentScene } from './intent'
import { mcpScene } from './mcp'
import { pluginsScene } from './plugins'
import { projectsScene } from './projects'
import { launchScene, railsScene } from './rails'

/** The scenes a page can ask for with `?scene=`. */
const SCENES = new Map<string, (language: string) => Scene>([['intent', intentScene], ['idea', ideaScene], ['day', dayScene], ['deliver', deliverScene], ['rails', railsScene], ['launch', launchScene], ['plugins', pluginsScene], ['projects', projectsScene], ['analytics', analyticsScene], ['mcp', mcpScene], ['companion', companionScene]])

/** The scene asked for, or the first one. */
export function sceneFor(id: string | null, language: string): Scene {
  return (SCENES.get(id ?? '') ?? intentScene)(language)
}
export const sceneIds = (): string[] => [...SCENES.keys()]
