import type { Scene } from '../scene'
import { intentScene } from './intent'

/** The scenes a page can ask for with `?scene=`. */
const SCENES = new Map<string, (language: string) => Scene>([['intent', intentScene]])

export function sceneFor(id: string | null, language: string): Scene | null {
  return (id && SCENES.get(id)?.(language)) || null
}
