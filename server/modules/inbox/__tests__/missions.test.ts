import { beforeEach, describe, expect, it } from 'vitest'
import { initDb, type DbInstance } from '../../../db'
import { initDesktopDb } from '../../../desktop-db'
import { setMissionHome } from '../../agents/runtime/mission-home'
import { createProjectInboxSource } from '../adapters/project-source'
import { collectInbox } from '../application'

const NOW = Date.parse('2026-10-24T12:00:00.000Z')
const iso = (offsetMs: number): string => new Date(NOW + offsetMs).toISOString()
const sqlTime = (offsetMs: number): string => iso(offsetMs).replace('T', ' ').slice(0, 19)

let db: DbInstance
let desktop: DbInstance
beforeEach(() => {
  db = initDb(':memory:')
  desktop = initDesktopDb(':memory:')
})

let caps: import('../../execution').CapStatus[] = []
const source = (projectId = 'p1', projectDb = db) =>
  createProjectInboxSource({ project: { id: projectId, name: projectId === 'p1' ? 'Alpha' : 'Beta' }, db: projectDb, desktopDb: desktop, caps: () => caps }, () => NOW)

function conversation(id: string, project: string | null, extra: { archived?: boolean; title?: string } = {}) {
  desktop.prepare('INSERT INTO agent_conversations (id, title, pinned_project_id, archived_at) VALUES (?, ?, ?, ?)').run(id, extra.title ?? `Mission ${id}`, project, extra.archived ? sqlTime(-1000) : null)
}
const wait = (id: string, mode: string, resumes = 1) => desktop.prepare('INSERT INTO desktop_settings (key, value) VALUES (?, ?)').run(`mission_network_wait:${id}`, JSON.stringify({
  key: `network:${id}:1`, since: iso(-600_000), deadline: iso(1_200_000), provider: 'claude', reason: "API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)",
  mode, paused: false, probes: 3, nextProbeAt: null, resumes, message: 'private message',
}))

describe('inbox: missions waiting on the network', () => {
  it('lists a mission that stopped waiting for its provider\'s network, never one that still waits by itself', () => {
    conversation('conv-net', 'p1', { title: 'Overnight importer' })
    conversation('conv-auto', 'p1')
    conversation('conv-home', null)
    wait('conv-net', 'manual')
    wait('conv-auto', 'auto', 0)
    wait('conv-home', 'manual')
    const items = source().collect()
    expect(items).toEqual([expect.objectContaining({
      id: 'p1:mission:network:conv-net:1:network-wait:0', kind: 'mission', action: 'open-mission', conversationId: 'conv-net', title: 'Overnight importer',
      // The provider's own error stays in the mission: a row is read in the language of the person.
      detail: null, at: iso(-600_000), version: 'network-wait:network:conv-net:1:1',
      card: { id: 'network:conv-net:1:network-wait:0', kind: 'network-wait', provider: 'claude' },
    })])
    expect(JSON.stringify(items)).not.toContain('private message')
  })

  it('says of one that has no title yet that it has none, for each surface to say it in the person\'s language', () => {
    conversation('conv-new', 'p1', { title: '' })
    wait('conv-new', 'manual')
    expect(source().collect()).toEqual([expect.objectContaining({ title: 'Untitled mission', untitled: true })])
  })

  it('a retry moves the version, so a dismissed item comes back', () => {
    conversation('conv-net', 'p1')
    wait('conv-net', 'manual', 1)
    const first = source().collect()[0]!.version
    desktop.prepare('DELETE FROM desktop_settings').run()
    wait('conv-net', 'manual', 2)
    expect(source().collect()[0]!.version).not.toBe(first)
  })

  it('drops archived missions, those that another computer has, other projects\' missions and unreadable waits', () => {
    conversation('archived', 'p1', { archived: true })
    wait('archived', 'manual')
    conversation('on-tower', 'p1')
    wait('on-tower', 'manual')
    setMissionHome(desktop, 'on-tower', 'tower')
    conversation('elsewhere', 'p2')
    wait('elsewhere', 'manual')
    conversation('unreadable', 'p1')
    desktop.prepare('INSERT INTO desktop_settings (key, value) VALUES (?, ?)').run('mission_network_wait:unreadable', '{not json')
    expect(source().collect()).toEqual([])
    expect(source('p2', initDb(':memory:')).collect().map((item) => item.conversationId)).toEqual(['elsewhere'])
  })

  it('a missing app database or mission table costs only the mission items', () => {
    caps = [{ scope: 'project', period: 'week', budgetUsd: 20, spentUsd: 21, exhausted: true, resetsAt: '2026-10-26T00:00:00.000Z' }]
    desktop.exec('DROP TABLE agent_conversations')
    expect(collectInbox([source()], () => new Date(NOW)).items.map((item) => item.kind)).toEqual(['limit'])
    expect(createProjectInboxSource({ project: { id: 'p1', name: 'Alpha' }, db, caps: () => caps }, () => NOW).collect().map((item) => item.kind)).toEqual(['limit'])
    caps = []
  })
})
