// The engine refuses some Specs and would answer the others: the settings of their project break it, the plan of their model is
// used up, or only the service of that model is down. The ones it refuses asked by turns, and nobody else ever did.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'

let app: Unattended
afterEach(async () => { await app.ends() })
const states = (ids: readonly number[], project = 'shop') => ids.map(id => [app.record(id, project).state, app.record(id, project).stop?.reason])

describe('the engine refuses two Specs and would answer the rest', () => {
  it.each([
    [1, { kind: 'fails', ...WORDS.overloaded }], [2, { kind: 'fails', ...WORDS.overloaded }], [2, { kind: 'fails', text: 'Execution error: the settings of this project could not be read' }],
  ] as const)('and the others are built, with %i at a time (%o)', { timeout: 60_000 }, async (places, refusal) => {
    app = await unattended({ places, projects: ['broken', 'shop'], everyMs: 60_000 })
    const refused = [app.rail('broken'), app.rail('broken')].map(id => app.record(id, 'broken').conversationId), fine = [app.rail(), app.rail(), app.rail()]
    app.engine.answers = ({ conversationId }) => refused.includes(conversationId) ? refusal : { kind: 'works', minutes: 20, delivers: true }
    await app.goesBy({ hours: 10 })
    expect(states(fine)).toEqual(fine.map(() => ['delivered', undefined]))
  })
})

describe('only one model has a limit, or is down', () => {
  it.each(["You've reached your Opus limit for this week. Switch models?", "You've hit your Opus limit · resets Tue at 9am"])('its week is used up, and the Specs of another one are built (%s)', { timeout: 60_000 }, async text => {
    app = await unattended({ places: 2, everyMs: 60_000, projects: ['shop', 'blog'] })
    const used = [app.rail('shop', { model: 'opus' }), app.rail('shop', { model: 'opus' })].map(id => app.record(id).conversationId), others = [app.rail('blog'), app.rail('blog'), app.rail('blog')]
    app.engine.answers = turn => used.includes(turn.conversationId) ? { kind: 'fails', text } : { kind: 'works', minutes: 20, delivers: true }
    await app.goesBy({ hours: 10 })
    expect(states(others, 'blog')).toEqual(others.map(() => ['delivered', undefined]))
  })

  it.each([1, 3])('its service is down for three hours: %i Specs of it wait, and are delivered when it is back', { timeout: 60_000 }, async howMany => {
    app = await unattended({ places: howMany + 1, everyMs: 60_000 })
    // The one of the other model works all night, in turns of ten minutes.
    const other = app.rail('shop', { model: 'sonnet' }), ids = Array.from({ length: howMany }, () => app.rail())
    let isBack = false
    app.engine.answers = turn => turn.spec === other ? { kind: 'works', minutes: 10 } : isBack ? { kind: 'works', minutes: 20, delivers: true } : { kind: 'fails', ...WORDS.overloaded }
    await app.goesBy({ hours: 3 })
    isBack = true
    await app.goesBy({ hours: 1 })
    expect(states(ids)).toEqual(ids.map(() => ['delivered', undefined]))
  })
})
