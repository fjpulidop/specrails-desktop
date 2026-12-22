/**
 * Scene "Plugins and Jira": the board of a project before it is connected to anything. The visitor opens
 * the plugins, connects it to its Jira project, and the issues arrive as cards that follow their Specs.
 */
import { DEMO_PROJECT } from '../project'
import type { Scene } from '../scene'
import { pluginsSceneText } from './plugins-text'
import { railsScene, script } from './rails'
import { railsSceneText } from './rails-text'

const ISSUES = [{ id: 61, key: 'SHOP-214' }, { id: 62, key: 'SHOP-209' }, { id: 63, key: 'SHOP-198' }]

export function pluginsScene(language: string, now = Date.now()): Scene {
  const text = pluginsSceneText(language), rails = railsSceneText(language), board = railsScene(language, now)
  const records = board.records.filter(({ state }) => state === 'closed')
  const issues = text.issues.map((issue, index) => ({ ...ISSUES[index]!, ...issue, ...(index < 2 ? { epic: { key: 'SHOP-180', name: text.epic } } : {}), priority: index === 0 ? 'high' as const : 'medium' as const }))
  const { title, description } = text.issues[0]!
  return {
    ...board, id: 'plugins', records, tickets: board.tickets.filter(({ id }) => records.some(record => record.id === id)), chains: [], past: {}, projects: [DEMO_PROJECT],
    builds: { 61: script(61, { title, problem: description, outcome: '', criteria: [title], steps: [text.step], review: text.review }, rails) },
    jira: { person: 'Ana Vega', projects: [{ key: 'SHOP', name: text.project }, { key: 'OPS', name: 'Operations' }], statuses: text.statuses, fields: text.fields, issues },
    reply: text.anything,
  }
}
