import { performance } from 'node:perf_hooks'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { initDb, type DbInstance } from '../../../db'
import { initDesktopDb } from '../../../desktop-db'
import { createInboxSources } from '../adapters/http'
import { createProjectInboxSource } from '../adapters/project-source'
import { collectInbox } from '../application'

// GET /api/inbox on a large app database: the missions that wait on the
// network are read once for every project of the request, never once per
// project, and the read follows the waits, not the history of the missions.

const NOW = Date.parse('2026-10-24T12:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000
const sqlTime = (offsetMs: number): string => new Date(NOW + offsetMs).toISOString().replace('T', ' ').slice(0, 19)
const PROJECTS = Array.from({ length: 12 }, (_, i) => ({ id: `project-${i}`, name: `Project ${i}`, slug: `inbox-scale-missing-${i}`, path: `/nonexistent/inbox-scale-${i}` }))
/** Limit for the whole projection, every project in one synchronous run (it is sliced per project in the route). */
const SYNC_LIMIT_MS = 50

let desktop: DbInstance
let contexts: Array<{ project: (typeof PROJECTS)[number]; db: DbInstance }>

let home: string
beforeAll(() => {
  // The Specrails home of these projects is empty: nothing is read from the person's own.
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'inbox-scale-'))
  vi.stubEnv('SPECRAILS_REGISTRY_HOME', home)
  desktop = initDesktopDb(':memory:')
  for (const trigger of ['agent_messages_fts_ai', 'agent_messages_fts_ad', 'agent_messages_fts_au']) desktop.exec(`DROP TRIGGER IF EXISTS ${trigger}`)
  const conversation = desktop.prepare('INSERT INTO agent_conversations (id, title, pinned_project_id, archived_at) VALUES (?, ?, ?, ?)')
  const message = desktop.prepare('INSERT INTO agent_messages (id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)')
  const setting = desktop.prepare('INSERT INTO desktop_settings (key, value) VALUES (?, ?)')
  const filler = 'x'.repeat(2_000)
  let seq = 0
  desktop.transaction(() => {
    PROJECTS.forEach((project) => {
      for (let c = 0; c < 20; c++) {
        const id = `${project.id}-conv-${c}`
        conversation.run(id, `Mission ${c}`, project.id, c === 19 ? sqlTime(-DAY) : null)
        for (let m = 0; m < 60; m++) message.run(`m${++seq}`, id, m % 2 ? 'assistant' : 'user', filler, sqlTime(-(10 + m) * DAY))
        setting.run(`unrelated:${id}`, filler)
      }
      // What waits now: one mission that stopped waiting for the network, one that still waits by itself.
      for (const [c, mode] of [[0, 'manual'], [1, 'auto']] as const) {
        const id = `${project.id}-conv-${c}`
        setting.run(`mission_network_wait:${id}`, JSON.stringify({ key: `network:${id}:1`, since: sqlTime(-60_000), provider: 'claude', reason: 'ENOTFOUND', mode, resumes: 1 }))
      }
    })
  })()
  contexts = PROJECTS.map((project) => ({ project, db: initDb(':memory:') }))
}, 60_000)
afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(home, { recursive: true, force: true }) })

const sources = () => createInboxSources({ listContexts: () => contexts, desktopDb: desktop } as never, () => NOW)

describe('inbox at scale (a large app database, many projects)', () => {
  it('reads every project\'s missions with one statement, whatever the number of projects', () => {
    const prepare = desktop.prepare.bind(desktop)
    let runs = 0
    desktop.prepare = ((sql: string) => {
      const statement = prepare(sql)
      return new Proxy(statement, { get: (target, key) => (key === 'all' || key === 'get' ? (...args: unknown[]) => { runs++; return (target[key] as (...a: unknown[]) => unknown)(...args) } : Reflect.get(target, key)) })
    }) as typeof desktop.prepare
    try {
      const snapshot = collectInbox(sources(), () => new Date(NOW))
      expect(runs).toBe(1)
      expect(snapshot.items).toHaveLength(PROJECTS.length)
    } finally {
      desktop.prepare = prepare
    }
  })

  it('gives each project only its own missions, the same ones a project read alone gets', () => {
    const shared = sources()
    for (const [index, source] of shared.entries()) {
      const own = source.collect()
      expect(own.map((item) => item.projectId)).toEqual([PROJECTS[index]!.id])
      const alone = createProjectInboxSource({ project: contexts[index]!.project, db: contexts[index]!.db, desktopDb: desktop }, () => NOW).collect()
      expect(own).toEqual(alone)
    }
  })

  it(`projects the whole inbox within ${SYNC_LIMIT_MS} ms of synchronous work`, () => {
    collectInbox(sources(), () => new Date(NOW)) // compiled statements, as on a running server
    const runs: number[] = []
    for (let i = 0; i < 5; i++) {
      const started = performance.now()
      collectInbox(sources(), () => new Date(NOW))
      runs.push(performance.now() - started)
    }
    const median = runs.sort((a, b) => a - b)[2]!
    console.info(`[inbox perf] ${PROJECTS.length} projects, ${PROJECTS.length * 20 * 60} messages: median ${median.toFixed(1)} ms`)
    expect(median).toBeLessThan(SYNC_LIMIT_MS)
  })
})
