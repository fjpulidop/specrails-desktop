import { afterEach, describe, expect, it } from 'vitest'
import type { InboxItem } from '../domain'
import { readScheduledWork, setScheduledWork, withSchedule, type ScheduledWork } from './schedule-source'

const shop = { id: 'shop', name: 'Shop' }, AT = '2026-12-25T21:00:00.000Z', names = (id: string): string => ({ claude: 'Claude' })[id] ?? id
const waits = (more: Partial<ScheduledWork['waiting'][number]> = {}): ScheduledWork['waiting'][number] => ({ projectId: 'shop', groupId: 'g1', startsAt: AT, endsAt: AT, why: 'missing', title: 'Export', specId: 7, count: 1, at: AT, lack: { code: 'commands', person: true, since: AT }, ...more }) as ScheduledWork['waiting'][number]
const work = (waiting: ScheduledWork['waiting'], hours: string[] = []): ScheduledWork => ({ waiting, hasHour: (project, what) => hours.includes(`${project}/${'spec' in what ? what.spec : what.chain}`) })
const item = (more: Partial<InboxItem>): InboxItem => ({ id: 'x', projectId: 'shop', projectName: 'Shop', kind: 'start', title: 'T', detail: null, at: AT, version: '1', action: 'open-spec', subjectId: '7', conversationId: null, specId: 7, ...more }) as InboxItem
afterEach(() => setScheduledWork(null))

describe('what is scheduled, in what waits for the person', () => {
  it('is there once the app has given it', () => {
    expect(readScheduledWork()).toBeNull()
    const all = work([]); setScheduledWork(() => all); expect(readScheduledWork()).toBe(all)
  })
  it('is of its project, and opens the schedule', () => {
    const [first, ...rest] = withSchedule([], work([waits(), waits({ projectId: 'web' })]), shop, names)
    expect(rest).toEqual([])
    expect(first).toMatchObject({ kind: 'missing', action: 'open-schedule', subjectId: 'g1', specId: 7, projectName: 'Shop', schedule: { why: 'missing', count: 1 } })
  })
  it('is another one when how many wait for it changes, and apart when the cause is another', () => {
    const [a, b, c] = [waits(), waits({ count: 2 }), waits({ lack: { code: 'push', person: true, since: AT } as never })].map(one => withSchedule([], work([one]), shop, names)[0]!)
    expect([a!.id === b!.id, a!.version === b!.version, a!.id === c!.id]).toEqual([true, false, false])
  })
  it('is left when its night is over', () => { expect(withSchedule([], work([waits({ why: 'over', lack: undefined, count: 3, halfway: 1 })]), shop, names)).toMatchObject([{ kind: 'left', version: 'left:over:3:1' }]) })
  it('does not ask to start what has an hour, and does not say twice that an agent is signed out', () => {
    const items = [item({ id: 'a' }), item({ id: 'b', specId: 8 }), item({ id: 'c', action: 'open-chain', subjectId: 'K1', specId: null }), item({ id: 'd', kind: 'blocked' as never, engine: { why: 'signin', of: 'claude' } as never })]
    const signin = waits({ lack: { code: 'signin', detail: 'Claude', person: true, since: AT } as never })
    expect(withSchedule(items, work([signin], ['shop/7', 'shop/K1']), shop, names).map(({ id }) => id)).toEqual(['b', 'd'])
    expect(withSchedule([], work([signin]), shop, names)).toHaveLength(1)
  })
})
