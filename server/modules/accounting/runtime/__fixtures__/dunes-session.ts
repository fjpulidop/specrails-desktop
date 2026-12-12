import Database from 'better-sqlite3'
import fs from 'fs'
import path from 'path'
import type { SessionEvent, Usage } from '../../../agent-sessions'

/**
 * A scaled-down Intent session shaped like mission ce702085 (Dec 11-12): a
 * user turn with no sub-agents, a user turn whose reported cost ($108.15) holds
 * four background Opus sub-agents, a 0-second continuation turn reporting $23.16
 * for 74,745 cache-read tokens, a stopped turn the provider never priced and the
 * next turn that carries its window. Token and cost figures are the real ones.
 */
export const FLOW = 'flow:f-dunes'
/** A journal event before Core stamps its time. */
export type Ev = SessionEvent extends infer E ? E extends unknown ? Omit<E, 'at'> : never : never

export const usage = (inputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number, costUsd: number): Usage =>
  ({ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, totalTokens: null, costUsd, costEstimated: false, model: 'claude-opus-5-5' })
export const none: Usage = { inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null, costUsd: null, costEstimated: false, model: null }
export const tick = (subagentId: string, totalTokens: number): Ev => ({ type: 'subagent.usage', subagentId, usage: { ...none, totalTokens }, toolUses: 1 })
export const tool = (turnId: string, toolUseId: string, name: string, phase: 'started' | 'completed', input?: unknown): Ev => ({ type: 'turn.tool', turnId, toolUseId, name, phase, ...(input ? { input } : {}) })
export const plan = (turnId: string, id: string, statuses: [string, string]): Ev[] => [
  tool(turnId, id, 'mcp__specrails__specrails_mission', 'started', { action: 'plan', title: 'Las dunas', steps: [{ content: 'Dunes playable', status: statuses[0] }, { content: 'The anthill', status: statuses[1] }] }),
  tool(turnId, id, 'mcp__specrails__specrails_mission', 'completed'),
]
export const agent = (subagentId: string, description: string): Ev => ({ type: 'subagent.started', subagentId, parentId: null, kind: 'background', agentType: 'general-purpose', description })

export const REPORTED = { tA: 1.6599505999999984, tB: 108.14750279999998, tC: 23.158222199999955, tE: 23.158399400000405 }

export const fixture: Ev[] = [
  { type: 'session.opened', driver: 'claude', model: 'opus', resumed: false, providerSessionRef: null },
  { type: 'session.process', state: 'started', generation: 1 },
  // A: one request, no sub-agents. The 2x (1-hour) cache-write tier explains it exactly.
  { type: 'turn.started', turnId: 'tA', origin: 'user', inputIds: ['in-a'] },
  ...plan('tA', 'p1', ['in_progress', 'pending']),
  { type: 'turn.completed', turnId: 'tA', status: 'completed', text: 'Ready', usage: usage(12, 1588, 732633, 185202, REPORTED.tA), context: { usedTokens: 185204, windowTokens: 1_000_000, model: 'claude-opus-5-5' } },
  // B: launches sub-agents in two plan steps; a shell helper reports no usage.
  { type: 'turn.started', turnId: 'tB', origin: 'user', inputIds: ['in-b'] },
  tool('tB', 'b1', 'Bash', 'started'), tool('tB', 'b1', 'Bash', 'completed'),
  tool('tB', 'b2', 'Agent', 'started'), tool('tB', 'b3', 'Agent', 'started'), tool('tB', 'b2', 'Agent', 'completed'), tool('tB', 'b3', 'Agent', 'completed'),
  agent('g-beetle', 'Beetle boss, twin, exit'),
  agent('g-bears', 'Bears as puppets'),
  { type: 'subagent.started', subagentId: 'sh-1', parentId: null, kind: 'foreground', agentType: 'shell', description: 'godot --import' },
  tick('g-beetle', 40_993), tick('g-beetle', 49_516), tick('g-bears', 51_023), tick('g-beetle', 94_525),
  ...plan('tB', 'p2', ['completed', 'in_progress']),
  agent('g-bat', 'Bat enemy and fusion'),
  { type: 'subagent.started', subagentId: 'g-codex', parentId: null, kind: 'background', agentType: 'general-purpose', description: 'Sound design', delegated: { driver: 'codex', model: 'gpt-6.1-sol' } },
  tick('g-bat', 121_672), tick('g-bears', 133_231), tick('g-beetle', 156_014), tick('g-bat', 213_059),
  { type: 'subagent.usage', subagentId: 'g-codex', usage: { ...none, inputTokens: 9000, outputTokens: 800, costUsd: 0.42 }, billing: 'separate' },
  { type: 'turn.completed', turnId: 'tB', status: 'interrupted', text: 'Underway', usage: usage(470, 246880, 46155010, 544342, REPORTED.tB), context: { usedTokens: 179526, windowTokens: 1_000_000, model: 'claude-opus-5-5' } },
  // C: a continuation turn of 100 output tokens that settles the sub-agents' spend since B.
  tick('g-beetle', 272_946), tick('g-bears', 120_332), tick('g-bat', 203_278),
  { type: 'turn.started', turnId: 'tC', origin: 'subagent', inputIds: [], trigger: { subagentIds: ['g-beetle'] } },
  { type: 'turn.completed', turnId: 'tC', status: 'completed', text: 'Beetle done', usage: usage(4, 100, 74745, 1323, REPORTED.tC), context: { usedTokens: 76072, windowTokens: 1_000_000, model: 'claude-opus-5-5' } },
  { type: 'subagent.phase', subagentId: 'g-beetle', phase: 'idle' },
  // D: stopped before the provider priced it: its window stays open.
  { type: 'turn.started', turnId: 'tD', origin: 'subagent', inputIds: [], trigger: { subagentIds: ['g-bat'] } },
  tick('g-bat', 251_775), tick('g-bears', 295_701),
  { type: 'turn.completed', turnId: 'tD', status: 'stopped', text: '', usage: none },
  // E: a fresh process; its reported delta also holds D's window.
  tick('g-bears', 166_316),
  { type: 'turn.started', turnId: 'tE', origin: 'user', inputIds: ['in-e'] },
  { type: 'turn.completed', turnId: 'tE', status: 'completed', text: 'Back', usage: usage(4, 1828, 0, 253137, REPORTED.tE), context: { usedTokens: 253141, windowTokens: 1_000_000, model: 'claude-opus-5-5' } },
]

/** The event as Core journals it at `seq` (deterministic time). */
export const stamped = (event: Ev, seq: number): SessionEvent =>
  ({ ...event, at: new Date(Date.UTC(2026, 11, 11, 21, 0, seq * 10)).toISOString() }) as SessionEvent

/**
 * Core's session journal for a scope, as Core writes it (`sessions`, `events`
 * keyed by session and seq, the event JSON with its `type` and `at`):
 * `<home>/.specrails/sessions/<scope>/sessions.sqlite`.
 */
export function writeCoreJournal(home: string, scope: string, sessions: Array<{ sessionId: string; conversationId: string; events: readonly Ev[] }>): string {
  const dir = path.join(home, '.specrails', 'sessions', scope)
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'sessions.sqlite')
  const db = new Database(file)
  try {
    db.pragma('journal_mode = WAL')
    db.exec(`CREATE TABLE IF NOT EXISTS sessions (session_id TEXT PRIMARY KEY, driver TEXT NOT NULL, cwd TEXT NOT NULL, metadata_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('open','closed')), last_seq INTEGER NOT NULL DEFAULT 0, snapshot_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS events (session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE, seq INTEGER NOT NULL, type TEXT NOT NULL,
        at TEXT NOT NULL, payload_json TEXT NOT NULL, PRIMARY KEY(session_id, seq)) WITHOUT ROWID;`)
    const session = db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    const event = db.prepare('INSERT INTO events (session_id, seq, type, at, payload_json) VALUES (?, ?, ?, ?, ?)')
    db.transaction(() => {
      for (const entry of sessions) {
        const at = stamped(entry.events[0]!, 1).at
        session.run(entry.sessionId, 'claude', '/tmp', JSON.stringify({ conversationId: entry.conversationId, surface: 'flow' }), 'open', entry.events.length, '{}', at, at)
        entry.events.forEach((raw, index) => {
          const full = stamped(raw, index + 1)
          event.run(entry.sessionId, index + 1, full.type, full.at, JSON.stringify(full))
        })
      }
    })()
  } finally {
    db.close()
  }
  return file
}
