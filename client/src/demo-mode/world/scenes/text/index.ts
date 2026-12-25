/** The words of every scene in one language. English and Spanish live beside each scene's shape; the others, here. */
import type { AnalyticsSceneText } from '../analytics-text'
import type { CloudSceneText } from '../cloud-text'
import type { CompanionSceneText } from '../companion-text'
import type { IntentSceneText } from '../intent-text'
import type { McpSceneText } from '../mcp-text'
import type { PluginsSceneText } from '../plugins-text'
import type { ProjectsSceneText } from '../projects-text'
import type { RailsSceneText } from '../rails-text'
import { de } from './de'
import { fr } from './fr'
import { it } from './it'
import { ja } from './ja'
import { pt } from './pt'
import { zh } from './zh'

export interface SceneTexts {
  intent: IntentSceneText
  rails: RailsSceneText
  projects: ProjectsSceneText
  analytics: AnalyticsSceneText
  mcp: McpSceneText
  companion: CompanionSceneText
  plugins: PluginsSceneText
  cloud: CloudSceneText
}

const TRANSLATED: Record<string, SceneTexts> = { fr, de, pt, it, zh, ja }

/** The words of one scene in each language of `text/`. */
export const translated = <Name extends keyof SceneTexts>(scene: Name): Record<string, SceneTexts[Name]> =>
  Object.fromEntries(Object.entries(TRANSLATED).map(([language, texts]) => [language, texts[scene]]))
