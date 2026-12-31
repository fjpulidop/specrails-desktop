/**
 * Leaves `scenes.json` at the root of the web demo: the scenes that this version has, by the names a page asks for them with (`?scene=`).
 * Whoever shows the demo offers only those: a release from before a scene was made does not have it.
 */
import type { Plugin } from 'vite'
import { SCENE_IDS } from './src/demo-mode/world/scenes/ids'

export const sceneList = (): Plugin => ({
  name: 'scene-list',
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'scenes.json', source: JSON.stringify(SCENE_IDS) }) },
})
