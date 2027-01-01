// The person throws away a Spec that is on its rail. It went on working, and one that cannot be found stopped the supervision of all.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'
import { PERSON } from '../../../specs/domain/spec-history'
import { softDeleteTicket } from '../../../specs/runtime/ticket-trash'

let app: Unattended
afterEach(async () => { await app.ends() })
const throwsAway = (id: number): unknown => softDeleteTicket(PERSON, app.projects.get('shop')!.env.ticketStorePath, id)

describe('a Spec that was thrown away', () => {
  it('while it waited for its engine is not tried, holds nothing, and is not built when the engine is back', async () => {
    app = await unattended({ places: 2 })
    const id = app.rail()
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.signedOut })
    await app.goesBy({ hours: 1 })
    throwsAway(id)
    const before = app.turnsOf(id).length
    await app.goesBy({ hours: 1 })
    app.engine.answers = () => ({ kind: 'works', minutes: 20 })
    await app.goesBy({ hours: 1 })
    expect([app.turnsOf(id).length - before, app.activeWork().runs, app.inbox()]).toEqual([0, 0, []])
  })

  it('after they wrote to it does not go back to its rail, and the others go on', async () => {
    app = await unattended({ places: 2, projects: ['shop', 'blog'] })
    const id = app.rail(), others = [app.rail('blog'), app.rail('blog'), app.rail('blog')]
    app.engine.answers = turn => turn.conversationId === app.record(id).conversationId ? { kind: 'works', minutes: 5 } : { kind: 'works', minutes: 25, delivers: true }
    await app.goesBy({ minutes: 3 })
    app.writes(id, 'How is it going?')
    await app.goesBy({ minutes: 10 })
    throwsAway(id)
    const before = app.turnsOf(id).length
    await app.goesBy({ hours: 3 })
    expect([app.turnsOf(id).length - before, others.map(other => app.standing(other, 'blog')), app.failures.length]).toEqual([0, ['delivered', 'delivered', 'delivered'], 0])
  })
})
