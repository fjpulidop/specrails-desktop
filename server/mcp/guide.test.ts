import { describe, it, expect } from 'vitest'
import { v2Catalog } from './v2'
import { missionTools } from './v2/tools/mission'
import { buildOperatorSystemPrompt } from '../modules/missions/runtime/agent-operator-prompt'
import { GUIDE_TOPICS, findGuideTopic, guideTopicIndexLines, normalizeGuideTopicId } from './guide'

const catalogActions = new Map<string, Set<string>>([
  ...v2Catalog().tools.map((tool) => [tool.name, new Set(Object.keys(tool.actions))] as [string, Set<string>]),
  ...missionTools().map((spec) => [spec.name, new Set((spec.inputSchema.action as unknown as { options: string[] }).options)] as [string, Set<string>]),
])

/** Every `specrails_x(y` or `specrails_x(action:'y'` named in a text, as `tool.action`, that the in-app agent is not served. */
function unknownCalls(text: string): string[] {
  return [...text.matchAll(/(specrails_[a-z]+)\((?:action:['"])?([a-z_]+)/g)]
    .filter(([, tool, action]) => !catalogActions.get(tool!)?.has(action!))
    .map(([, tool, action]) => `${tool}.${action}`)
}

describe('operator guide topics', () => {
  it('has unique, normalised ids and one-line "when" descriptions', () => {
    const ids = GUIDE_TOPICS.map((entry) => entry.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const entry of GUIDE_TOPICS) {
      expect(normalizeGuideTopicId(entry.id)).toBe(entry.id)
      expect(entry.when).not.toContain('\n')
    }
  })

  it('finds a loosely spelled id and nothing else', () => {
    expect(findGuideTopic(' Rail_launch Cards ')?.id).toBe('rail-launch-cards')
    expect(findGuideTopic('nope')).toBeNull()
  })

  it('renders the index the operator core embeds: one line per topic, in order', () => {
    const lines = guideTopicIndexLines().split('\n')
    expect(lines).toEqual(GUIDE_TOPICS.map((entry) => `- \`${entry.id}\` — ${entry.when}`))
  })

  it('says first that cloud profiles may be switched off', () => {
    const body = findGuideTopic('setup-and-projects')!.body(), off = body.indexOf('enabled: false')
    expect(off).toBeGreaterThan(0)
    // Off is how every installation is until the person turns them on: nothing of them is offered before asking.
    for (const later of [/signing in/i, /another computer is building/, /recovery code/]) expect(body.search(later), String(later)).toBeGreaterThan(off)
  })

  it('names only calls an in-app agent is served', () => {
    for (const entry of GUIDE_TOPICS) expect(unknownCalls(entry.body()), entry.id).toEqual([])
    // Nor does what every turn carries.
    expect(unknownCalls(buildOperatorSystemPrompt())).toEqual([])
  })

  it('has the form of a whole plan in the topic that the core sends to', () => {
    const body = findGuideTopic('chains')!.body().replace(/\s+/g, ' ')
    for (const phrase of ['only when the person asks for the whole plan', '`later` says the rest', 'takes `plan`, its name, and `steps`: an Intent each, in order, four to a call', '`step: 2` corrects one', 'something they can open and try', 'asked in each of them in the same words', '(`completes`)']) expect(body, phrase).toContain(phrase)
  })

  it('describes the new flow and none of the retired ones', () => {
    const all = GUIDE_TOPICS.map((entry) => entry.body()).join('\n')
    for (const phrase of ['specrails_mission(intent)', '`steps`', 'Auto Check', '`agree` and `undo`', '`words`', 'deliver', 'independent review', 'keep the bar', 'No progress', 'chains', 'workspace-plan', 'acknowledge_updates']) {
      expect(all.toLowerCase()).toContain(phrase.toLowerCase())
    }
    expect(all).not.toMatch(/specrails_(runs|rails|blueprint|deliveries|jobs|guide)\b/)
    expect(all).not.toMatch(/intent-draft|flow-offer|```rail-launch|OpenSpec|addend|SMASH|\bscribe\b|hand off|loopId|milestone_|review packet/i)
    // Prose says limit; code spans (a rule's key, an action name) keep their names.
    expect(all.replace(/`[^`]*`/g, '')).not.toMatch(/\bbudget\b/i)
  })

  it('is byte-stable', () => {
    for (const entry of GUIDE_TOPICS) {
      expect(entry.body()).toBe(entry.body())
      expect(entry.body()).not.toMatch(/\$\{|undefined|\[object /)
    }
  })
})
