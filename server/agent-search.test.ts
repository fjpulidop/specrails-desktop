import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import express from 'express'
import request from 'supertest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { initDesktopDb } from './desktop-db'
import type { DbInstance } from './db'
import {
  addAgentMessage,
  createAgentConversation,
  deleteAgentConversation,
  deleteAgentMessagesByIds,
  foldSearchText,
  searchAgentConversations,
  searchMissions,
  updateAgentConversation,
  updateAgentMessageContent,
  MISSION_SEARCH_MAX_LIMIT,
} from './modules/agents/runtime/agent-store'
import { fillSearchIndex, renewSearchIndex, searchIndexLeft } from './modules/agents/runtime/search-index'
import { createAgentChatRouter } from './modules/missions/runtime/agent-chat-router'
import type { AgentChatManager } from './modules/missions/runtime/agent-chat-manager'

let db: DbInstance

beforeEach(() => {
  db = initDesktopDb(':memory:')
})

afterEach(() => {
  db.close()
})

function conversation(title: string | null, opts: { pinnedProjectId?: string | null } = {}) {
  const c = createAgentConversation(db, { provider: 'claude', pinnedProjectId: opts.pinnedProjectId ?? null })
  if (title !== null) updateAgentConversation(db, c.id, { title })
  return c
}

function ftsRows(): number {
  return (db.prepare('SELECT count(*) AS c FROM agent_messages_fts').get() as { c: number }).c
}

describe('foldSearchText', () => {
  it('lowercases and strips diacritics', () => {
    expect(foldSearchText('Revisar la MISIÓN de déploy')).toBe('revisar la mision de deploy')
  })
})

describe('mission search index', () => {
  it('follows inserts, content updates and deletes through the triggers', () => {
    const c = conversation('Some mission')
    expect(searchAgentConversations(db, 'gravity flip')).toEqual([])

    const m = addAgentMessage(db, { conversationId: c.id, role: 'assistant', content: 'we should add a gravity flip power-up' })
    expect(ftsRows()).toBe(1)
    expect(searchAgentConversations(db, 'gravity flip').map((h) => h.conversation.id)).toEqual([c.id])

    updateAgentMessageContent(db, m.id, 'we should add a wall kick instead')
    expect(ftsRows()).toBe(1)
    expect(searchAgentConversations(db, 'gravity flip')).toEqual([])
    expect(searchAgentConversations(db, 'wall kick').map((h) => h.messageId)).toEqual([m.id])

    deleteAgentMessagesByIds(db, [m.id])
    expect(ftsRows()).toBe(0)
    expect(searchAgentConversations(db, 'wall kick')).toEqual([])
  })

  it('drops index rows when the owning conversation is deleted (cascade)', () => {
    const c = conversation('Doomed')
    addAgentMessage(db, { conversationId: c.id, role: 'user', content: 'ephemeral content here' })
    expect(ftsRows()).toBe(1)
    deleteAgentConversation(db, c.id)
    expect(ftsRows()).toBe(0)
    expect(searchAgentConversations(db, 'ephemeral')).toEqual([])
  })

  it('leaves out what the app writes in a mission, which no search gives back', async () => {
    const c = conversation('Some mission')
    addAgentMessage(db, { conversationId: c.id, role: 'user', content: 'read the notes' })
    const work = addAgentMessage(db, { conversationId: c.id, role: 'system', content: '{"kind":"turn-work","calls":1}' })
    updateAgentMessageContent(db, work.id, '{"kind":"turn-work","calls":2}')
    expect(ftsRows()).toBe(1)
    renewSearchIndex(db)
    await fillSearchIndex(db, 0)
    expect(ftsRows()).toBe(1)
    deleteAgentMessagesByIds(db, [work.id])
    expect(ftsRows()).toBe(1)
  })

  it('goes with a message that changes its place, and stays with it when the database is compacted', () => {
    const c = conversation('Some mission')
    const [first, second, third] = ['the notes of the shop', 'the prices of the shop', 'the hours of the shop'].map((content) => addAgentMessage(db, { conversationId: c.id, role: 'user', content }))
    deleteAgentMessagesByIds(db, [first!.id])
    db.prepare('UPDATE agent_messages SET rowid = (SELECT MAX(rowid) + 1 FROM agent_messages) WHERE id = ?').run(second!.id)
    db.exec('VACUUM')
    expect(ftsRows()).toBe(2)
    updateAgentMessageContent(db, second!.id, 'the offers of the shop')
    expect(ftsRows()).toBe(2)
    expect(searchAgentConversations(db, 'prices')).toEqual([])
    deleteAgentMessagesByIds(db, [second!.id])
    expect(searchAgentConversations(db, 'offers')).toEqual([])
    expect(searchAgentConversations(db, 'hours').map((h) => h.messageId)).toEqual([third!.id])
  })

  it('takes a mission out in the time of its own messages, however many there are in the app', () => {
    const others = conversation('Others'), doomed = conversation('Doomed')
    const insert = db.prepare("INSERT INTO agent_messages (id, conversation_id, role, content) VALUES (?, ?, 'user', ?)")
    const fill = (id: string, count: number): void => { for (let at = 0; at < count; at++) insert.run(`${id}-${at}`, id, `${at} the table is kept until the shop closes and nobody else can take it`) }
    db.transaction(() => { fill(others.id, 12_000); fill(doomed.id, 300) })()
    const at = performance.now()
    deleteAgentConversation(db, doomed.id)
    expect(performance.now() - at).toBeLessThan(200)
    expect(ftsRows()).toBe(12_000)
  })

})

describe('the missions of an earlier version', () => {
  const say = (conversationId: string, content: string) => addAgentMessage(db, { conversationId, role: 'user', content })
  const found = async (query: string) => (await searchMissions(db, query)).map((h) => h.conversation.id)
  const foundOf = (...queries: string[]) => Promise.all(queries.map(found))
  const theOneBefore = () => (db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'agent_messages_fts_before%'").all() as { name: string }[]).map((table) => table.name)
  /** It is seen after each of its steps. */
  const until = async (isSo: () => boolean) => { while (!isSo()) await new Promise((resolve) => { setImmediate(resolve) }) }
  let dir: string, memory: DbInstance
  /** One that can be closed and opened again. */
  const onDisk = () => { memory = db; db = initDesktopDb(path.join(dir, 'desktop.sqlite')) }
  const openAgain = () => { db.close(); db = initDesktopDb(path.join(dir, 'desktop.sqlite')) }
  beforeEach(() => { vi.spyOn(console, 'log').mockImplementation(() => undefined); dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-search-index-')); memory = db })
  afterEach(() => {
    vi.restoreAllMocks()
    if (db !== memory) { db.close(); db = memory }
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('are all found before they are in the index, each of them once and by what it says now', async () => {
    const one = conversation('One'), other = conversation('Other')
    const first = say(one.id, 'the receipt of the shop'), gone = say(other.id, 'the receipt that nobody wants')
    say(one.id, 'a receipt with its date')
    say(other.id, 'the hours of the shop')
    renewSearchIndex(db)
    expect([ftsRows(), searchIndexLeft(db)]).toEqual([0, 4])
    expect(await foundOf('receipt', 'hours')).toEqual([[one.id, other.id], [other.id]])

    updateAgentMessageContent(db, first.id, 'the invoice of the shop')
    deleteAgentMessagesByIds(db, [gone.id])
    say(one.id, 'one more receipt')
    const meanwhile = await foundOf('receipt', 'invoice', 'hours', 'nobody')
    expect(meanwhile).toEqual([[one.id], [one.id], [other.id], []])

    await fillSearchIndex(db, 0)
    expect([ftsRows(), searchIndexLeft(db)]).toEqual([4, null])
    expect(await foundOf('receipt', 'invoice', 'hours', 'nobody')).toEqual(meanwhile)
  })

  it('are searched a few at a time while they are not in the index, and no more once nobody waits', async () => {
    const old = conversation('Old'), long = conversation('Long')
    say(old.id, 'the hours of the shop')
    db.transaction(() => { for (let at = 0; at < 2_000; at++) say(long.id, `${at} the table is kept until the shop closes`) })()
    renewSearchIndex(db)
    let turns = 0, isOver = false
    const count = () => { turns++; if (!isOver) setImmediate(count) }
    setImmediate(count)
    expect(await foundOf('hours', 'table')).toEqual([[old.id], [long.id]])
    isOver = true
    expect(turns).toBeGreaterThan(3)

    const nobody = new AbortController(), asked = searchMissions(db, 'hours', 20, nobody.signal)
    nobody.abort()
    expect(await asked).toEqual([])
  })

  it('go on into the index from where it was when the app closed, the newest first', async () => {
    onDisk()
    const c = conversation('Long')
    for (let at = 1; at <= 200; at++) say(c.id, `${at} ${'the table is kept until the shop closes '.repeat(20)}`)
    renewSearchIndex(db)
    void fillSearchIndex(db, 0)
    await until(() => ftsRows() > 0)
    const inIt = ftsRows()
    expect([inIt < 200, searchIndexLeft(db)]).toEqual([true, 200 - inIt])
    expect(db.prepare('SELECT MAX(rowid) AS last FROM agent_messages_fts').get()).toEqual({ last: 200 })
    openAgain()
    expect(searchIndexLeft(db)).toBe(200 - inIt)
    await fillSearchIndex(db, 0)
    expect([ftsRows(), searchIndexLeft(db)]).toEqual([200, null])
  })

  it('are in the way of nobody: the index of before is put aside, and goes a little at a time', async () => {
    onDisk()
    const c = conversation('Many')
    db.transaction(() => { for (let at = 0; at < 700; at++) say(c.id, `${at} the table is kept until the shop closes`) })()
    renewSearchIndex(db)
    const left = () => (db.prepare('SELECT count(*) AS c FROM agent_messages_fts_before_content').get() as { c: number }).c
    expect(left()).toBe(700)
    void fillSearchIndex(db, 0)
    await until(() => left() < 700)
    const then = left()
    expect(then).toBeGreaterThan(0)
    openAgain()
    expect([left(), await found('shop')]).toEqual([then, [c.id]])
    await fillSearchIndex(db, 0)
    expect([theOneBefore(), ftsRows(), await found('shop')]).toEqual([[], 700, [c.id]])
  })

  it('do not keep the app from opening when the index of before is damaged', async () => {
    const c = conversation('Fine')
    say(c.id, 'the hours of the shop')
    db.unsafeMode(true)
    db.exec('DROP TABLE agent_messages_fts_docsize')
    db.unsafeMode(false)
    renewSearchIndex(db)
    expect([theOneBefore(), await found('hours')]).toEqual([[], [c.id]])
    await fillSearchIndex(db, 0)
    expect([ftsRows(), await found('hours')]).toEqual([1, [c.id]])
  })
})

describe('searchAgentConversations', () => {
  it('returns [] for a blank query', () => {
    conversation('Anything')
    expect(searchAgentConversations(db, '   ')).toEqual([])
  })

  it('matches a mid-word content fragment and returns a highlighted snippet', () => {
    const c = conversation('Weekly sync')
    const m = addAgentMessage(db, {
      conversationId: c.id,
      role: 'assistant',
      content: 'I looked into the Tetris scoring bug and the multiplier resets one line too early.',
    })
    const [hit] = searchAgentConversations(db, 'etris')
    expect(hit.conversation.id).toBe(c.id)
    expect(hit.match).toBe('content')
    expect(hit.messageId).toBe(m.id)
    expect(hit.snippet).not.toBeNull()
    const { text, ranges } = hit.snippet!
    expect(text).toContain('Tetris scoring bug')
    expect(ranges.length).toBeGreaterThan(0)
    const [start, end] = ranges[0]
    expect(text.slice(start, end).toLowerCase()).toContain('etris')
    // Markers never leak into the plain text.
    expect(text).not.toMatch(/[\u0001\u0002]/)
  })

  it('folds diacritics in both directions for titles and content', () => {
    const titled = conversation('Revisar la misión de deploy')
    const bodied = conversation('Other')
    addAgentMessage(db, { conversationId: bodied.id, role: 'user', content: 'hablemos de la configuración del pipeline' })

    expect(searchAgentConversations(db, 'mision').map((h) => [h.conversation.id, h.match])).toEqual([[titled.id, 'title']])
    expect(searchAgentConversations(db, 'MISIÓN').map((h) => h.conversation.id)).toEqual([titled.id])
    expect(searchAgentConversations(db, 'configuracion').map((h) => h.conversation.id)).toEqual([bodied.id])
    expect(searchAgentConversations(db, 'configuración').map((h) => h.conversation.id)).toEqual([bodied.id])
  })

  it('takes both apostrophes as the same in titles and content, also in a short query', () => {
    const titled = conversation('Ce que fait l’agent')
    const curly = conversation('Un'), straight = conversation('Deux')
    addAgentMessage(db, { conversationId: curly.id, role: 'assistant', content: 'Voici l’écran d’accueil' })
    addAgentMessage(db, { conversationId: straight.id, role: 'user', content: "change l'écran d'accueil" })
    const found = (query: string) => searchAgentConversations(db, query).map((h) => h.conversation.id).sort()

    expect([found("l'agent"), found('l’agent')]).toEqual([[titled.id], [titled.id]])
    expect([found("l'écran d'accueil"), found('l’écran d’accueil')]).toEqual([[curly.id, straight.id].sort(), [curly.id, straight.id].sort()])
    expect(found("d'")).toEqual([curly.id, straight.id].sort())
    const { text, ranges } = searchAgentConversations(db, "l'écran").find((h) => h.conversation.id === curly.id)!.snippet!
    expect(text.slice(...ranges[0])).toBe('l’écran')
  })

  it('never matches system rows (PR-decision envelopes)', () => {
    const c = conversation('Ship it')
    addAgentMessage(db, {
      conversationId: c.id,
      role: 'system',
      content: '{"kind":"pr_decision","prDeliveryId":"cde4450d-cf81-4cb2-a481-a2d82687f5a2","projectId":"51633d2d"}',
    })
    expect(searchAgentConversations(db, 'cde4450d')).toEqual([])
    expect(searchAgentConversations(db, 'prDeliveryId')).toEqual([])
    expect(searchAgentConversations(db, 'cd')).toEqual([])
  })

  it('ranks title matches before content matches and keeps one row per mission', () => {
    const byContent = conversation('Unrelated title')
    addAgentMessage(db, { conversationId: byContent.id, role: 'user', content: 'first tetris question' })
    addAgentMessage(db, { conversationId: byContent.id, role: 'assistant', content: 'second tetris answer with more tetris words' })
    // Created later → newer updated_at, but still ranks below the title hit.
    const byTitle = conversation('Tetris rewrite')

    const hits = searchAgentConversations(db, 'tetris')
    expect(hits.map((h) => [h.conversation.id, h.match])).toEqual([
      [byTitle.id, 'title'],
      [byContent.id, 'content'],
    ])
    expect(hits[0].snippet).toBeNull()
    expect(hits[1].snippet?.text).toContain('tetris')
  })

  it('attaches the content snippet to a title hit that also matches by content', () => {
    const c = conversation('Tetris rewrite')
    const m = addAgentMessage(db, { conversationId: c.id, role: 'assistant', content: 'the tetris board is 10 by 20' })
    const [hit] = searchAgentConversations(db, 'tetris')
    expect(hit.match).toBe('title')
    expect(hit.messageId).toBe(m.id)
    expect(hit.snippet?.text).toContain('tetris board')
  })

  it('answers short queries through the substring fallback', () => {
    const c = conversation('Short')
    const m = addAgentMessage(db, { conversationId: c.id, role: 'user', content: 'run npx vitest --ui please' })
    const [hit] = searchAgentConversations(db, 'ui')
    expect(hit.conversation.id).toBe(c.id)
    expect(hit.match).toBe('content')
    expect(hit.messageId).toBe(m.id)
    expect(hit.snippet?.text).toContain('--ui')
    const [start, end] = hit.snippet!.ranges[0]
    expect(hit.snippet!.text.slice(start, end)).toBe('ui')
    // LIKE wildcards are escaped, not interpreted.
    expect(searchAgentConversations(db, '%')).toEqual([])
  })

  it('treats FTS operators in the query as literal text', () => {
    const c = conversation('Ops')
    addAgentMessage(db, { conversationId: c.id, role: 'user', content: 'what does "foo AND bar" mean here?' })
    expect(searchAgentConversations(db, 'foo AND bar').map((h) => h.conversation.id)).toEqual([c.id])
    expect(searchAgentConversations(db, '"foo')).toHaveLength(1)
    expect(() => searchAgentConversations(db, 'NOT (')).not.toThrow()
  })

  it('caps results at the requested limit and the hard maximum', () => {
    for (let i = 0; i < 5; i++) {
      const c = conversation(`Alpha mission ${i}`)
      addAgentMessage(db, { conversationId: c.id, role: 'user', content: `alpha body ${i}` })
    }
    expect(searchAgentConversations(db, 'alpha', 2)).toHaveLength(2)
    expect(searchAgentConversations(db, 'alpha', 0)).toHaveLength(1)
    expect(searchAgentConversations(db, 'alpha', 10_000)).toHaveLength(5)
    expect(MISSION_SEARCH_MAX_LIMIT).toBe(50)
  })
})

describe('GET /api/agent/search', () => {
  function app() {
    const a = express()
    a.use(express.json())
    a.use('/api/agent', createAgentChatRouter({
      manager: {} as unknown as AgentChatManager,
      desktopDb: db,
    }))
    return a
  }

  it('rejects a missing or blank q', async () => {
    expect((await request(app()).get('/api/agent/search')).status).toBe(400)
    expect((await request(app()).get('/api/agent/search?q=%20%20')).status).toBe(400)
  })

  it('returns ranked hits and clamps limit', async () => {
    const c = conversation('Tetris rewrite')
    addAgentMessage(db, { conversationId: c.id, role: 'assistant', content: 'tetris board is 10 by 20' })
    for (let i = 0; i < 3; i++) {
      const other = conversation(`Other ${i}`)
      addAgentMessage(db, { conversationId: other.id, role: 'user', content: `tetris note ${i}` })
    }

    const res = await request(app()).get('/api/agent/search?q=tetris')
    expect(res.status).toBe(200)
    expect(res.body.results).toHaveLength(4)
    expect(res.body.results[0]).toMatchObject({ match: 'title', conversation: { id: c.id } })
    expect(res.body.results[0].snippet.ranges[0]).toHaveLength(2)

    const limited = await request(app()).get('/api/agent/search?q=tetris&limit=2')
    expect(limited.body.results).toHaveLength(2)

    const junk = await request(app()).get('/api/agent/search?q=tetris&limit=abc')
    expect(junk.status).toBe(200)
    expect(junk.body.results).toHaveLength(4)
  })
})
