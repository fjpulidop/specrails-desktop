/**
 * The scenes of the demo, by the name that a page asks for them with (`?scene=`), the first one for whoever asks for none. Nothing is
 * imported here: the build reads it too, to leave the list in the demo it makes (`scenes.json`), for the pages that show it.
 */
export const SCENE_IDS = ['intent', 'idea', 'day', 'deliver', 'rails', 'launch', 'plugins', 'projects', 'analytics', 'mcp', 'companion', 'cloud', 'night'] as const
export type SceneId = (typeof SCENE_IDS)[number]
