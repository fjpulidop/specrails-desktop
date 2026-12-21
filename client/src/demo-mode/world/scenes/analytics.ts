/** Scene "Analytics": three months of work in three projects, and what each part of it cost. */
import type { DesktopProject } from '../../../hooks/useDesktop'
import { newMission } from '../mission-world'
import { DEMO_PROJECT } from '../project'
import type { Scene } from '../scene'
import { cardOf, savedSpec } from '../spec-seeds'
import { analyticsSceneText } from './analytics-text'

const other = (number: number, name: string): DesktopProject => ({ ...DEMO_PROJECT, id: `demo-project-00${number}`, slug: name, name, path: `/Users/demo/code/${name}`, db_path: `/Users/demo/.specrails/projects/${name}/jobs.sqlite` })

export function analyticsScene(language: string, now = Date.now()): Scene {
  const text = analyticsSceneText(language), shop = other(2, 'shop-web'), help = other(3, 'help-center')
  const ago = (hours: number): string => new Date(now - hours * 3_600_000).toISOString()
  const groups = [{ project: DEMO_PROJECT, weight: 0.62, first: 41, ...text.app }, { project: shop, weight: 0.34, first: 21, ...text.shop }, { project: help, weight: 0.16, first: 11, ...text.help }]
  const cards = groups.flatMap(({ project, first, specs }) => specs.map((title, index) => ({ project, record: savedSpec(first + index, { title, problem: title, outcome: title, criteria: [{ text: title }] }, ago(20 * (index + 1))) })))
  return {
    id: 'analytics',
    mode: 'kanban',
    route: '/analytics',
    projects: groups.map(group => group.project),
    homes: Object.fromEntries(cards.map(({ project, record }) => [record.id, project.id])),
    missions: groups.flatMap(({ project, missions }) => missions.map((title, index) => ({ conversation: newMission(`demo-talk-${project.id}-${index}`, title, ago(9 * (index + 1)), project.id), messages: [] }))),
    records: cards.map(card => card.record),
    tickets: cards.map(card => cardOf(card.record)),
    reader: () => [],
    builds: {},
    spending: { projects: groups.map(({ project, weight, first, specs, missions }) => ({ id: project.id, name: project.name, weight, specs: specs.map((title, index) => ({ id: first + index, title })), missions })) },
    reply: text.anything,
  }
}
