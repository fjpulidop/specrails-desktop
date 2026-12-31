/** Scene "Analytics": three months of work in three projects, and what each part of it cost. */
import type { SpecRecord } from '../../../../../server/modules/specs/domain/spec-record'
import type { DesktopProject } from '../../../hooks/useDesktop'
import { anyBuild } from '../any-build'
import { newMission } from '../mission-world'
import { DEMO_PROJECT } from '../project'
import type { PastBuild, Scene } from '../scene'
import { cardOf, closedSpec, deliveredSpec, savedSpec } from '../spec-seeds'
import { spentOn } from '../spending-world'
import { analyticsSceneText } from './analytics-text'
import { cardIntent, type Card } from './cards-text'
import { mcpSceneText } from './mcp-text'
import { railsSceneText } from './rails-text'

/** A Spec on the board of a project: what it is about and, when it was built, how many days ago, in how many minutes and for how much. */
interface Work { about: Card; title: string; built?: [days: number, minutes: number, usd: number] }

const other = (number: number, name: string): DesktopProject => ({ ...DEMO_PROJECT, id: `demo-project-00${number}`, slug: name, name, path: `/Users/demo/code/${name}`, db_path: `/Users/demo/.specrails/projects/${name}/jobs.sqlite` })

export function analyticsScene(language: string, now = Date.now()): Scene {
  const text = analyticsSceneText(language), rails = railsSceneText(language), [byCustomer, session, currency] = rails.done
  const [exported, dates, invoice, message, preferences, passkey] = text.app.specs, [map, installments, cart] = text.shop.specs, [firstSteps, search] = text.help.specs
  const ago = (hours: number): string => new Date(now - hours * 3_600_000).toISOString()
  // The oldest first. What was built yesterday waits to be merged, and the last one of each project to be built.
  const groups: Array<{ project: DesktopProject; weight: number; first: number; missions: string[]; specs: Work[] }> = [
    {
      project: DEMO_PROJECT, weight: 0.62, first: 36, missions: text.app.missions, specs: [
        { about: 'again', title: mcpSceneText(language).again.title, built: [55, 148, 4.36] }, { about: 'currency', title: currency!, built: [44, 171, 4.72] }, { about: 'session', title: session!, built: [36, 103, 3.38] },
        { about: 'byCustomer', title: byCustomer!, built: [27, 96, 2.64] }, { about: 'payments', title: rails.payments.title, built: [21, 164, 4.41] }, { about: 'export', title: exported!, built: [16, 74, 1.93] },
        { about: 'dates', title: dates!, built: [12, 58, 1.47] }, { about: 'invoice', title: invoice!, built: [7, 132, 3.58] }, { about: 'message', title: message!, built: [4, 91, 2.35] },
        { about: 'preferences', title: preferences!, built: [1, 117, 3.12] }, { about: 'passkey', title: passkey! },
      ],
    },
    { project: other(2, 'shop-web'), weight: 0.34, first: 21, missions: text.shop.missions, specs: [{ about: 'map', title: map!, built: [9, 139, 3.74] }, { about: 'installments', title: installments!, built: [1, 104, 2.81] }, { about: 'cart', title: cart! }] },
    { project: other(3, 'help-center'), weight: 0.16, first: 11, missions: text.help.missions, specs: [{ about: 'firstSteps', title: firstSteps!, built: [18, 62, 1.58] }, { about: 'search', title: search! }] },
  ]
  const past: Record<number, PastBuild> = {}
  /** The Spec as its board has it: closed, waiting for its merge or still to be built. */
  function stands(project: DesktopProject, id: number, { about, title, built }: Work, index: number): SpecRecord {
    const intent = cardIntent(language, about, title)
    if (!built) return savedSpec(id, intent, ago(3 + index))
    const [days, minutes, usd] = built, ended = ago(24 * days), saved = savedSpec(id, intent, ago(24 * days + minutes / 60 + 1)), { steps, branch, prUrl, review } = anyBuild(saved, project.name, language)
    const delivered = deliveredSpec(saved, { branch, prUrl, review: review.summary, proofs: steps.flatMap(({ proofs = [] }) => proofs) }, `demo-mission-${id}`, ended)
    past[id] = { minutes, spentUsd: usd, checks: 'passing', log: [{ at: ago(24 * days + minutes / 60), code: 'started' }, { at: ended, code: 'waiting-ci' }, { at: ago(24 * days - 0.1), code: 'finished' }] }
    return days > 1 ? closedSpec(delivered, ago(24 * days - 2)) : delivered
  }
  const boards = groups.map(group => ({ ...group, records: group.specs.map((spec, index) => stands(group.project, group.first + index, spec, index)) })), records = boards.flatMap(board => board.records)
  const talk = (id: string, title: string, at: string, project: DesktopProject, content?: string): Scene['missions'][number] => ({ conversation: newMission(id, title, at, project.id), messages: content ? [{ id: `${id}-end`, conversation_id: id, role: 'assistant', content, created_at: at }] : [] })
  return {
    id: 'analytics',
    mode: 'kanban',
    route: '/analytics',
    projects: groups.map(({ project }) => project),
    homes: Object.fromEntries(boards.flatMap(({ project, records: own }) => own.map(({ id }) => [id, project.id]))),
    missions: boards.flatMap(({ project, missions, records: own }) => [
      ...missions.map((title, index) => talk(`demo-talk-${project.id}-${index}`, title, ago(9 * (index + 1)), project)),
      ...own.filter(({ conversationId }) => conversationId).map(({ conversationId, title, updatedAt }) => talk(conversationId!, title, updatedAt, project, rails.readyAlone)),
    ]),
    records,
    tickets: records.map(record => cardOf(record)),
    reader: () => [],
    builds: {},
    past,
    spending: { projects: boards.map(({ project, weight, missions, records: own }) => ({ id: project.id, name: project.name, weight, specs: spentOn(own, past), missions })) },
    reply: text.anything,
  }
}
