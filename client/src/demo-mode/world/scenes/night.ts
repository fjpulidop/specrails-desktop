/** Three projects with Specs that begin by themselves tonight, in the moment `?state=` says (`world/schedule-world.ts`). */
import { newChain } from '../../../../../server/modules/specs/domain/spec-chain'
import { startBuilding, type SpecRecord } from '../../../../../server/modules/specs/domain/spec-record'
import type { AgentMessage } from '../../../features/missions/lib/agent-api'
import { missionWorld, newMission } from '../mission-world'
import { nightText, type NightText } from '../night-text'
import { DEMO_PROJECT } from '../project'
import { BOOKING, SHOP, WEB } from '../schedule-world'
import type { Scene } from '../scene'
import { cardOf, deliveredSpec, savedSpec, stoppedSpec, type SeedIntent } from '../spec-seeds'
import { cardIntent } from './cards-text'
import { railsSceneText } from './rails-text'

const MISSION: Record<number, string> = { 17: 'm-week', 18: 'm-remind', 19: 'm-cancel', 20: 'm-remind', 31: 'm-search', 32: 'm-home', 51: 'm-choose', 52: 'm-email', 53: 'm-chain', 54: 'm-dates', 55: 'm-dates' }

/** What each one is about: as many criteria as `CRITERIA` counts in `world/schedule-world.ts`. */
function intents(language: string, { specs, about, more }: NightText): Record<number, SeedIntent> {
  const own = Object.entries(about).map(([id, [problem, outcome, ...criteria]]) => [id, { title: specs[Number(id) as keyof typeof about], problem, outcome, criteria: criteria.map(text => ({ text })) }])
  const { sending } = railsSceneText(language)
  const told: Record<keyof typeof more, SeedIntent> = {
    31: cardIntent(language, 'search', specs[31]), 51: cardIntent(language, 'preferences', specs[51]), 52: cardIntent(language, 'message', specs[52]),
    53: { title: specs[53], problem: sending.problem, outcome: sending.outcome, criteria: sending.criteria.map(text => ({ text })) }, 54: cardIntent(language, 'dates', specs[54]),
  }
  const others = Object.entries(told).map(([id, intent]) => [id, { ...intent, criteria: [...intent.criteria, ...more[Number(id) as keyof typeof more].map(text => ({ text }))] }])
  return Object.fromEntries([...own, ...others])
}

export function nightScene(language: string, now = Date.now()): Scene {
  const params = new URLSearchParams(window.location.search), text = nightText(language), isMorning = ['morning', 'missed', 'reasons', 'one'].includes(params.get('state') ?? ''), isWorking = (params.get('state') ?? '') === 'working', byHand = ['tonight', 'several'].includes(params.get('state') ?? 'tonight')
  const ago = (minutes: number): string => new Date(now - minutes * 60_000).toISOString(), H = 60
  const project = (id: string, name: string) => ({ ...DEMO_PROJECT, id, slug: name, name, path: `/Users/demo/code/${name}`, db_path: `/Users/demo/.specrails/projects/${name}/jobs.sqlite` })
  const homeOf = (id: number): string => (id < 30 ? BOOKING : id < 50 ? WEB : SHOP)
  const saved = Object.entries(intents(language, text)).map(([id, intent]) => savedSpec(Number(id), intent, ago(9 * H), MISSION[Number(id)]))
  const seed = (record: SpecRecord): SpecRecord => {
    const { id } = record
    if (byHand && id === 17) return startBuilding(record, 'alone', ago(42), MISSION[id]!)
    if (params.get('state') === 'morning' && [17, 19, 31, 51, 54].includes(id)) return deliveredSpec(record, { branch: `spec/${id}`, prUrl: `https://github.com/example/shop/pull/${id + 90}`, review: '' }, MISSION[id]!, ago(6 * H))
    if (params.get('state') === 'morning' && id === 52) return stoppedSpec(record, { rule: 'noProgress', reason: 'The same verification failed 3 times.' /* The supervisor's: the panel says it by its rule. */ }, MISSION[id]!, ago(6 * H))
    return record
  }
  const records = saved.map(seed)
  const ages: Record<string, number> = isMorning ? { chain: 9, dates: 7, email: 6, choose: 7, week: 8, cancel: 5, remind: 12, search: 6, home: 13 } : { chain: 25 / 60, dates: 1, week: 0, cancel: 7 / 60, remind: 3, search: 2, home: 4 }
  const talk: AgentMessage[] = [{ id: 'chain-ask', conversation_id: 'm-chain', role: 'user', content: text.ask, delivery_status: 'delivered', created_at: ago(27) }, { id: 'chain-plan', conversation_id: 'm-chain', role: 'assistant', content: `${text.reply}\n\n\`\`\`schedule-plan\n${JSON.stringify({ version: 1, specs: ['chain:shop/K1', 'spec:shop/54', 'spec:booking/19'], at: '23:30', until: '7:00', spendUsd: 20, reason: text.reason })}\n\`\`\``, created_at: ago(26) }]
  const mission = (key: keyof typeof text.missions, projectId: string) => (ages[key] === undefined ? [] : [{ conversation: newMission(`m-${key}`, text.missions[key], ago(ages[key]! * H + 0.5), projectId), messages: key === 'chain' && params.has('plan-card') ? talk : [{ id: `${key}-1`, conversation_id: `m-${key}`, role: 'assistant', content: text.reply.split('.')[0]!, created_at: ago(ages[key]! * H + 1) } satisfies AgentMessage] }])
  window.setTimeout(() => { if (byHand) missionWorld.stand('m-week'); if (isWorking || params.get('state') === 'several') { missionWorld.stand('m-search') } }, 0)
  return {
    id: 'night', mode: params.get('mode') === 'kanban' ? 'kanban' : 'agent', route: params.get('route') ?? '/schedule', ...(params.get('opens') ? { opens: params.get('opens')! } : {}),
    projects: [project(SHOP, text.shop), project(BOOKING, text.booking), project(WEB, text.web)],
    homes: Object.fromEntries(records.map(({ id }) => [id, homeOf(id)])),
    missions: [...mission('email', SHOP), ...mission('chain', SHOP), ...mission('dates', SHOP), ...mission('choose', SHOP), ...mission('week', BOOKING), ...mission('cancel', BOOKING), ...mission('remind', BOOKING), ...mission('search', WEB), ...mission('home', WEB)],
    records, tickets: records.map((record) => cardOf(record)), reader: () => [], builds: {}, past: byHand ? { 17: { minutes: 42, spentUsd: 1.52, log: [] } } : {},
    chains: [newChain('K1', { name: text.chain, specs: [51, 52, 53], conversationId: 'm-chain' }, (id) => saved.find((record) => record.id === id), () => undefined, ago(8 * H))],
    reply: text.anything,
  }
}
