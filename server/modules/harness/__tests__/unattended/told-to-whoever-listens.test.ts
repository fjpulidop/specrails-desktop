// The session expires in the night. Who has the window open sees it in the inbox when it is there, whoever waits through MCP is
// woken for it once, and the conversation of each Spec has one row for its wait: not three for each try, nor something unread.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'
import { specJournalDrafts } from '../../../../mcp/v2/core/spec-events'
import { eventJournalFor, stopEventJournal } from '../../../events-journal'
import { summaryOf } from '../../runtime/intent-shown'

let app: Unattended
afterEach(async () => { stopEventJournal(app.db); await app.ends() })
const signedOut = async (howMany: number, everyMs?: number): Promise<number[]> => {
  app = await unattended({ at: '2026-12-25T00:00:00.000Z', places: 2, everyMs })
  app.engine.answers = () => ({ kind: 'fails', ...WORDS.signedOut })
  return Array.from({ length: howMany }, () => app.rail())
}

describe('the session of the engine expired', () => {
  it.each([1, 5])('the window is told as soon as the inbox has it, with %i Specs', { timeout: 60_000 }, async howMany => {
    await signedOut(howMany)
    while (!app.inbox().length) await app.goesBy({ seconds: 15 })
    const asked = Date.now()
    await app.goesBy({ minutes: 1 })
    const told = app.moved.find(({ at }) => Date.parse(at) >= asked - 15_000)
    expect(told && Date.parse(told.at) - asked).toBeLessThanOrEqual(30_000)
  })

  it('whoever waits for what needs the person is woken once, for the Spec and not for each failed turn', { timeout: 60_000 }, async () => {
    await signedOut(5, 60_000)
    await app.goesBy({ hours: 8 })
    const journal = eventJournalFor(app.db), { env } = app.projects.get('shop')!
    for (const message of app.messages) journal.ingest(message as never)
    for (const { projectId, record, asks } of app.moved) journal.record(specJournalDrafts({ type: 'spec_record_updated', projectId, ticketId: record.id, summary: summaryOf(env, record), asks } as never))
    journal.flush()
    expect(journal.read(0, { match: 'attention' } as never, 500).events.map(({ refKind, hold }) => [refKind, hold])).toEqual([['spec', 'signin']])
  })

  /** What the conversations of these Specs say, but for what was said to their agents. */
  const said = (ids: number[]): string[][] => ids.map(id => (app.db.prepare("SELECT role, content FROM agent_messages WHERE conversation_id = ? AND NOT (role = 'user') ORDER BY rowid").all(app.record(id).conversationId) as Array<{ role: string; content: string }>).map(({ content }) => content))

  it('each conversation says it in one row, which says too when it is over', { timeout: 60_000 }, async () => {
    const ids = await signedOut(3, 60_000)
    await app.goesBy({ hours: 8 })
    const rows = (): string[][] => said(ids)
    expect(rows().map(contents => contents.length)).toEqual([1, 1, 1])
    expect(rows().flat().every(content => content.includes('waiting-signin') && !content.includes('isOver'))).toBe(true)
    app.engine.answers = () => ({ kind: 'works', minutes: 20, delivers: true })
    app.retries(app.inbox()[0]!)
    await app.goesBy({ hours: 1 })
    expect(rows().every(contents => contents.filter(content => content.includes('rail-wait')).length === 1 && contents[0]!.includes('isOver'))).toBe(true)
    // Nothing of a failed try is unread, and no window shows a notice of it.
    expect(app.messages.filter(message => (message as { type: string }).type === 'agent_error').every(message => 'waits' in (message as object))).toBe(true)
  })

  it('the row says that it is over when the person takes the Spec up, and there is another one if it goes back to its rail and still waits', { timeout: 60_000 }, async () => {
    const [id] = await signedOut(1, 60_000), waits = (): boolean[] => said([id!])[0]!.filter(content => content.includes('rail-wait')).map(content => !content.includes('isOver'))
    await app.goesBy({ hours: 1 })
    expect(waits()).toEqual([true])
    app.writes(id!, 'How is it going?')
    expect(waits()).toEqual([false])
    await app.goesBy({ minutes: 45 })
    expect([app.record(id!).mode, app.standing(id!), waits()]).toEqual(['alone', 'paused-signin', [false, true]])
  })
})
