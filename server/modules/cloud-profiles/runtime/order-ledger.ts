/**
 * What was asked between this computer and the others, in both directions, and whom this one accepts orders from, in
 * `desktop.sqlite`. An order is written here before it is carried out, and that it is here is what makes it never be carried
 * out again. The text of a message is not kept.
 */
import type { DbInstance } from '../../../db'
import type { OrderState } from '../domain/order-state'
import { readReply, writeReply, type OrderKind, type OrderReply } from '../domain/orders'

/** Migration body, appended to the list in `server/desktop-db.ts`. */
export const ORDERS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS cloud_orders (
    direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
    id TEXT NOT NULL,
    peer TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT,
    profile_id TEXT,
    cloud_project_id TEXT,
    item TEXT,
    title TEXT NOT NULL DEFAULT '',
    seq INTEGER NOT NULL DEFAULT 0,
    taken INTEGER NOT NULL DEFAULT 0,
    at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    state TEXT NOT NULL,
    reply TEXT,
    replies INTEGER NOT NULL DEFAULT 0,
    answered INTEGER NOT NULL DEFAULT 0,
    body TEXT,
    created_at INTEGER NOT NULL,
    changed_at INTEGER NOT NULL,
    PRIMARY KEY (direction, id)
  );
  CREATE INDEX IF NOT EXISTS cloud_orders_changed ON cloud_orders (changed_at);
  CREATE TABLE IF NOT EXISTS cloud_order_senders (
    device_id TEXT PRIMARY KEY,
    since INTEGER NOT NULL
  );
`
export interface OrderRow {
  direction: 'in' | 'out'
  id: string
  /** The other computer, or phone, and what it was called then. */
  peer: string
  name: string
  /** Null: it was not an order of the list. So is what follows. */
  kind: OrderKind | null
  profile: string | null
  /** In the cloud. */
  project: string | null
  item: string | null
  /** Of the Spec, the chain or the mission, for when it is not there any more. */
  title: string
  seq: number
  /** It came to be this computer's to carry out: the next one of the same sender goes above its number. */
  taken: boolean
  at: number
  expiresAt: number
  state: OrderState
  reply: OrderReply | null
  /** The number of the last answer. */
  replies: number
  /** Of one that came: the server has how it ended. */
  answered: boolean
  /** Of one that goes, as it is sent, until the server says that it has it. */
  body: string | null
  /** By the clock of this computer. */
  createdAt: number
  changedAt: number
}

export const KEPT_MS = 90 * 24 * 60 * 60_000
const PAGE = 100
const isOpen = "state IN ('sending', 'waiting', 'running')"

interface Stored { direction: 'in' | 'out'; id: string; peer: string; name: string; kind: string | null; profile_id: string | null; cloud_project_id: string | null; item: string | null; title: string; seq: number; taken: number; at: number; expires_at: number; state: string; reply: string | null; replies: number; answered: number; body: string | null; created_at: number; changed_at: number }
const asRow = (row: Stored): OrderRow => ({
  direction: row.direction, id: row.id, peer: row.peer, name: row.name, kind: row.kind as OrderKind | null, profile: row.profile_id, project: row.cloud_project_id, item: row.item, title: row.title, seq: row.seq, taken: !!row.taken,
  at: row.at, expiresAt: row.expires_at, state: row.state as OrderState, reply: row.reply === null ? null : readReply(new TextEncoder().encode(row.reply)), replies: row.replies, answered: !!row.answered, body: row.body, createdAt: row.created_at, changedAt: row.changed_at,
})
const asStored = (row: OrderRow): Stored => ({
  direction: row.direction, id: row.id, peer: row.peer, name: row.name, kind: row.kind, profile_id: row.profile, cloud_project_id: row.project, item: row.item, title: row.title, seq: row.seq, taken: Number(row.taken),
  at: row.at, expires_at: row.expiresAt, state: row.state, reply: row.reply && new TextDecoder().decode(writeReply(row.reply)), replies: row.replies, answered: Number(row.answered), body: row.body, created_at: row.createdAt, changed_at: row.changedAt,
})
const COLUMNS = ['direction', 'id', 'peer', 'name', 'kind', 'profile_id', 'cloud_project_id', 'item', 'title', 'seq', 'taken', 'at', 'expires_at', 'state', 'reply', 'replies', 'answered', 'body', 'created_at', 'changed_at']

export type OrderLedger = ReturnType<typeof createOrderLedger>
export function createOrderLedger(db: DbInstance) {
  const find = (direction: OrderRow['direction'], id: string): OrderRow | undefined => { const row = db.prepare('SELECT * FROM cloud_orders WHERE direction = ? AND id = ?').get(direction, id) as Stored | undefined; return row && asRow(row) }
  const several = (sql: string, ...values: unknown[]): OrderRow[] => (db.prepare(sql).all(...values) as Stored[]).map(asRow)
  return {
    find,
    /** Throws when it is already here: what is written once is done once. */
    add(row: OrderRow): void { db.prepare(`INSERT INTO cloud_orders (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map(name => `@${name}`).join(', ')})`).run(asStored(row)) },
    change(direction: OrderRow['direction'], id: string, patch: Partial<Pick<OrderRow, 'state' | 'reply' | 'replies' | 'answered' | 'body' | 'taken'>>, now: number): void {
      const before = find(direction, id)
      if (before) db.prepare(`UPDATE cloud_orders SET ${COLUMNS.slice(2).map(name => `${name} = @${name}`).join(', ')} WHERE direction = @direction AND id = @id`).run(asStored({ ...before, ...patch, changedAt: now }))
    },
    /** The ones whose end is not known here. */
    open: (direction: OrderRow['direction']): OrderRow[] => several(`SELECT * FROM cloud_orders WHERE direction = ? AND ${isOpen} ORDER BY created_at, id`, direction),
    /** The ones that came and ended, and the server has not been told how. */
    unanswered: (): OrderRow[] => several(`SELECT * FROM cloud_orders WHERE direction = 'in' AND answered = 0 AND NOT ${isOpen} ORDER BY created_at, id`),
    lastTaken: (peer: string, project: string, item: string): number => (db.prepare("SELECT MAX(seq) AS seq FROM cloud_orders WHERE direction = 'in' AND taken = 1 AND peer = ? AND cloud_project_id = ? AND item = ?").get(peer, project, item) as { seq: number | null }).seq ?? 0,
    /** How many others of each kind came from the sender of this one in that time, whatever became of them, and how many were carried out. A clock that was put back forgives none. */
    cameBeside: (id: string, peer: string, since: number): Array<{ kind: OrderKind | null; all: number; taken: number }> =>
      db.prepare("SELECT kind, COUNT(*) AS \"all\", SUM(taken) AS taken FROM cloud_orders WHERE direction = 'in' AND peer = ? AND created_at > ? AND id <> ? GROUP BY kind").all(peer, since, id) as Array<{ kind: OrderKind | null; all: number; taken: number }>,
    /** Newest first. `before`: the last one of the page before. */
    page(before?: { createdAt: number; id: string }, size = PAGE): OrderRow[] {
      return before ? several('SELECT * FROM cloud_orders WHERE (created_at, id) < (?, ?) ORDER BY created_at DESC, id DESC LIMIT ?', before.createdAt, before.id, size) : several('SELECT * FROM cloud_orders ORDER BY created_at DESC, id DESC LIMIT ?', size)
    },
    /** The last ones that went from here, for whoever shows what each thing waits for. */
    sentSince: (since: number): OrderRow[] => several(`SELECT * FROM cloud_orders WHERE direction = 'out' AND (${isOpen} OR changed_at > ?) ORDER BY created_at DESC, id DESC LIMIT ?`, since, PAGE),
    /** An order about a mission has come in since then. */
    cameSince: (since: number): boolean => !!db.prepare("SELECT 1 FROM cloud_orders WHERE direction = 'in' AND (kind LIKE 'mission.%' OR kind IN ('call', 'connect')) AND created_at > ? LIMIT 1").get(since),
    /** Specrails was closed with a line open: where this computer was then is of no use any more. */
    forgetLines(): void { db.prepare(`UPDATE cloud_orders SET reply = '{"v":1,"state":"done"}' WHERE kind = 'connect' AND reply LIKE '%"sdp"%'`).run() },
    prune(now: number): void { db.prepare(`DELETE FROM cloud_orders WHERE created_at < ? AND NOT ${isOpen}`).run(now - KEPT_MS) },
    /** Another person's account. */
    clear(): void { db.transaction(() => { db.prepare('DELETE FROM cloud_orders').run(); db.prepare('DELETE FROM cloud_order_senders').run() })() },

    /** Since when this computer accepts orders from that one. Null: it does not. */
    acceptedSince: (peer: string): number | null => (db.prepare('SELECT since FROM cloud_order_senders WHERE device_id = ?').get(peer) as { since: number } | undefined)?.since ?? null,
    senders: (): string[] => (db.prepare('SELECT device_id FROM cloud_order_senders ORDER BY device_id').all() as Array<{ device_id: string }>).map(({ device_id }) => device_id),
    /** Accepted already, the moment stays: nothing older enters by asking twice. */
    accept(peer: string, now: number): void { db.prepare('INSERT INTO cloud_order_senders (device_id, since) VALUES (?, ?) ON CONFLICT (device_id) DO NOTHING').run(peer, now) },
    stopAccepting(peer: string): void { db.prepare('DELETE FROM cloud_order_senders WHERE device_id = ?').run(peer) },
  }
}
