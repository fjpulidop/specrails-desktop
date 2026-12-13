import { performance } from 'node:perf_hooks'
import { beforeAll, describe, expect, it } from 'vitest'
import { initDb, type DbInstance } from '../../../db'
import { initDesktopDb } from '../../../desktop-db'
import { createInboxSources } from '../adapters/http'
import { createProjectInboxSource } from '../adapters/project-source'
import { collectInbox } from '../application'

// GET /api/inbox on a large app database: mission cards were read once per
// project, each read scanning every message ever written. Now one indexed read
// serves every project, so the cost follows the recent messages, not history.

const NOW = Date.parse('2026-10-24T12:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000
const sqlTime = (offsetMs: number): string => new Date(NOW + offsetMs).toISOString().replace('T', ' ').slice(0, 19)
const PROJECTS = Array.from({ length: 12 }, (_, i) => ({ id: `project-${i}`, name: `Project ${i}` }))
/** Budget for the whole projection, every project in one synchronous run (it is sliced per project in the route). */
const SYNC_BUDGET_MS = 50

let desktop: DbInstance
let contexts: Array<{ project: { id: string; name: string }; db: DbInstance }>

beforeAll(() => {
  desktop = initDesktopDb(':memory:')
  // The fixture needs no full-text index: inserting it is what would take time.
  for (const trigger of ['agent_messages_fts_ai', 'agent_messages_fts_ad', 'agent_messages_fts_au']) desktop.exec(`DROP TRIGGER IF EXISTS ${trigger}`)
  const conversation = desktop.prepare('INSERT INTO agent_conversations (id, title, pinned_project_id, archived_at) VALUES (?, ?, ?, ?)')
  const message = desktop.prepare('INSERT INTO agent_messages (id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)')
  const filler = 'x'.repeat(2_000)
  let seq = 0
  desktop.transaction(() => {
    PROJECTS.forEach((project, p) => {
      for (let c = 0; c < 20; c++) {
        const id = `${project.id}-conv-${c}`
        conversation.run(id, `Mission ${c}`, project.id, c === 19 ? sqlTime(-DAY) : null)
        // A long history outside the card window: launch proposals, CI offers and chatter.
        for (let m = 0; m < 60; m++) {
          const at = -(10 + m) * DAY
          const role = m % 3 === 0 ? 'user' : m % 3 === 1 ? 'assistant' : 'system'
          const content = role === 'assistant' ? `${filler}\n\`\`\`rail-launch\n{"ticketIds":[${m + 1}]}\n\`\`\``
            : role === 'system' ? JSON.stringify({ kind: 'pr-ci-offer', projectId: project.id, prDeliveryId: `old-${m}`, state: 'offered', filler })
              : filler
          message.run(`m${++seq}`, id, role, content, sqlTime(at))
        }
      }
      // What waits now: one launch proposal and one CI offer per project.
      message.run(`m${++seq}`, `${project.id}-conv-0`, 'assistant', `Ready.\n\`\`\`rail-launch\n{"ticketIds":[${p + 1}]}\n\`\`\``, sqlTime(-60_000))
      message.run(`m${++seq}`, `${project.id}-conv-1`, 'system', JSON.stringify({ kind: 'pr-ci-offer', projectId: project.id, prDeliveryId: `d-${p}`, prNumber: 100 + p, state: 'offered' }), sqlTime(-30_000))
    })
  })()
  contexts = PROJECTS.map((project) => ({ project, db: initDb(':memory:') }))
}, 60_000)

const sources = () => createInboxSources({ listContexts: () => contexts, desktopDb: desktop } as never, () => NOW)

describe('inbox at scale (a large app database, many projects)', () => {
  it('reads every project\'s mission cards with three statements (proposals, CI offers, network waits), whatever the number of projects', () => {
    const prepare = desktop.prepare.bind(desktop)
    let runs = 0
    desktop.prepare = ((sql: string) => {
      const statement = prepare(sql)
      return new Proxy(statement, { get: (target, key) => (key === 'all' || key === 'get' ? (...args: unknown[]) => { runs++; return (target[key] as (...a: unknown[]) => unknown)(...args) } : Reflect.get(target, key)) })
    }) as typeof desktop.prepare
    try {
      const snapshot = collectInbox(sources(), () => new Date(NOW))
      expect(runs).toBe(3)
      expect(snapshot.items).toHaveLength(PROJECTS.length * 2)
    } finally {
      desktop.prepare = prepare
    }
  })

  it('gives each project only its own cards, the same ones a project read alone gets', () => {
    const shared = sources()
    for (const [index, source] of shared.entries()) {
      const own = source.collect()
      expect(own.map((item) => item.projectId)).toEqual([PROJECTS[index]!.id, PROJECTS[index]!.id])
      const alone = createProjectInboxSource({ project: contexts[index]!.project, db: contexts[index]!.db, desktopDb: desktop }, () => NOW).collect()
      expect(own).toEqual(alone)
    }
  })

  it(`projects the whole inbox within ${SYNC_BUDGET_MS} ms of synchronous work`, () => {
    collectInbox(sources(), () => new Date(NOW)) // compiled statements, as on a running server
    const runs: number[] = []
    for (let i = 0; i < 5; i++) {
      const started = performance.now()
      collectInbox(sources(), () => new Date(NOW))
      runs.push(performance.now() - started)
    }
    const median = runs.sort((a, b) => a - b)[2]!
    console.info(`[inbox perf] ${PROJECTS.length} projects, ${PROJECTS.length * 20 * 61} messages: median ${median.toFixed(1)} ms`)
    expect(median).toBeLessThan(SYNC_BUDGET_MS)
  })
})
