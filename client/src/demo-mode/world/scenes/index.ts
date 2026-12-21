import type { Scene } from '../scene'
import { analyticsScene } from './analytics'
import { intentScene } from './intent'
import { projectsScene } from './projects'
import { railsScene } from './rails'

/** The scenes a page can ask for with `?scene=`. */
const SCENES = new Map<string, (language: string) => Scene>([['intent', intentScene], ['rails', railsScene], ['projects', projectsScene], ['analytics', analyticsScene]])

export function sceneFor(id: string | null, language: string): Scene | null {
  return (id && SCENES.get(id)?.(language)) || null
}
