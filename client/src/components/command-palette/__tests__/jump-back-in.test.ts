import { describe, it, expect } from 'vitest'
import { JUMP_BACK_IN_MAX, buildJumpBackIn, refreshJumpEntries, type JumpMission, type JumpSources } from '../jump-back-in'

const at = (minutesAgo: number) => new Date(Date.UTC(2026, 10, 18, 12, 0) - minutesAgo * 60_000).toISOString()

const mission = (id: string, minutesAgo: number, over: Partial<JumpMission> = {}): JumpMission => ({
  id, title: `Mission ${id}`, pinned_project_id: 'p1', updated_at: at(minutesAgo), archivedAt: null, ...over,
})

function sources(over: Partial<JumpSources> = {}): JumpSources {
  return {
    missions: [], attention: new Set(), attentionKinds: new Map(), streaming: new Set(), unread: new Set(), ...over,
  }
}

const keys = (src: JumpSources, max?: number) => buildJumpBackIn(src, max).map((e) => e.key)

describe('buildJumpBackIn', () => {
  it('is empty without data', () => {
    expect(buildJumpBackIn(sources())).toEqual([])
  })

  it('lists the most recent missions newest first; a mission waiting on the person is not moved ahead', () => {
    const src = sources({
      missions: [mission('m-recent', 1), mission('m-decision', 30), mission('m-unread', 10), mission('m-idle', 200)],
      attention: new Set(['m-decision']),
      unread: new Set(['m-unread']),
    })
    expect(keys(src)).toEqual(['mission:m-recent', 'mission:m-unread', 'mission:m-decision', 'mission:m-idle'])
  })

  it('carries no inbox item (the palette has one row that opens the inbox instead)', () => {
    const src = { ...sources({ missions: [mission('m', 1)] }), inbox: [{ id: 'i1' }] } as unknown as JumpSources
    expect(keys(src)).toEqual(['mission:m'])
  })

  it('leads with the open project\'s newest row; the rest stays newest first', () => {
    const src = sources({
      activeProjectId: 'p1',
      missions: [mission('m-elsewhere', 2, { pinned_project_id: 'p2' }), mission('m-elsewhere-2', 5, { pinned_project_id: 'p2' }), mission('m-here', 40), mission('m-here-old', 60)],
    })
    expect(keys(src)).toEqual(['mission:m-here', 'mission:m-elsewhere', 'mission:m-elsewhere-2', 'mission:m-here-old'])
    // A mission pinned to no project counts as here.
    expect(keys(sources({ activeProjectId: 'p1', missions: [mission('m-elsewhere', 2, { pinned_project_id: 'p2' }), mission('m-unpinned', 30, { pinned_project_id: null })] })))
      .toEqual(['mission:m-unpinned', 'mission:m-elsewhere'])
  })

  it('maps each mission to its run state with the domain mapper', () => {
    const src = sources({
      missions: [mission('fail', 3), mission('dec', 4), mission('live', 5), mission('unread', 6), mission('idle', 7)],
      attention: new Set(['fail', 'dec']),
      attentionKinds: new Map([['fail', 'failed']]),
      streaming: new Set(['live']),
      unread: new Set(['unread']),
    })
    const states = Object.fromEntries(buildJumpBackIn(src, 20).map((e) => [e.key, e.state]))
    expect(states).toEqual({
      'mission:fail': 'failed', 'mission:dec': 'review', 'mission:unread': 'needs-input',
      'mission:live': 'working', 'mission:idle': null,
    })
  })

  it('caps the group at six rows and skips archived missions', () => {
    const src = sources({
      missions: [mission('archived', 0, { archivedAt: at(0) }), ...Array.from({ length: 7 }, (_, i) => mission(`m${i}`, i + 1))],
    })
    expect(JUMP_BACK_IN_MAX).toBe(6)
    expect(keys(src)).toEqual(['mission:m0', 'mission:m1', 'mission:m2', 'mission:m3', 'mission:m4', 'mission:m5'])
    expect(keys(src, 2)).toEqual(['mission:m0', 'mission:m1'])
  })

  it('sorts an unparseable time last', () => {
    const src = sources({ missions: [mission('bad', 0, { updated_at: 'nope' }), mission('ok', 500)] })
    expect(keys(src)).toEqual(['mission:ok', 'mission:bad'])
  })
})

describe('refreshJumpEntries (frozen order)', () => {
  it('keeps the order chosen at open while states and titles update in place', () => {
    const first = sources({ missions: [mission('a', 1), mission('b', 2), mission('c', 3)], streaming: new Set(['c']) })
    const frozen = buildJumpBackIn(first)
    expect(frozen.map((e) => e.key)).toEqual(['mission:a', 'mission:b', 'mission:c'])

    // b now needs the person and is the newest; c failed; a new mission appeared.
    const later = sources({
      missions: [mission('new', 1), mission('a', 1, { title: 'Renamed' }), mission('b', 0), mission('c', 0)],
      attention: new Set(['b', 'c']),
      attentionKinds: new Map([['c', 'failed']]),
    })
    const rows = refreshJumpEntries(frozen, later)
    expect(rows.map((e) => e.key)).toEqual(['mission:a', 'mission:b', 'mission:c'])
    expect(rows.map((e) => e.state)).toEqual([null, 'review', 'failed'])
    expect(rows[0].title).toBe('Renamed')
    // Recomputed (next opening) the order follows the new data.
    expect(keys(later)[0]).toBe('mission:b')
  })

  it('keeps a row whose subject disappeared with its last known look', () => {
    const frozen = buildJumpBackIn(sources({ missions: [mission('gone', 1)], attention: new Set(['gone']), attentionKinds: new Map([['gone', 'failed']]) }))
    const rows = refreshJumpEntries(frozen, sources())
    expect(rows).toEqual(frozen)
    expect(rows[0].state).toBe('failed')
  })
})

describe('missions that another computer has', () => {
  it('say which one, and never run here', () => {
    const elsewhere = { computerId: 'tower', name: 'Tower', workingSince: at(3) }
    const src = sources({ missions: [mission('there', 1, { elsewhere }), mission('here', 2)], attention: new Set(['here']), streaming: new Set(['there']) })
    const [there, here] = buildJumpBackIn(src)
    expect(there).toMatchObject({ id: 'there', state: null, elsewhere })
    expect(here!.state).not.toBeNull()
    expect(here).not.toHaveProperty('elsewhere')
    // Continued here while the palette is open: the row says so in its place.
    const [now] = refreshJumpEntries([there!], { ...src, missions: [mission('there', 1)] })
    expect(now!.state).not.toBeNull()
    expect(now).not.toHaveProperty('elsewhere')
  })
  it('wait for the person here when nobody else can be asked', () => {
    // The computer that had it left the account: the lists of missions mark it, and so does the palette.
    const src = sources({ missions: [mission('there', 1, { elsewhere: { computerId: 'gone', name: 'Tower' } })], attention: new Set(['there']) })
    expect(buildJumpBackIn(src)[0]!.state).toBe(buildJumpBackIn({ ...src, missions: [mission('there', 1)] })[0]!.state)
  })
})
