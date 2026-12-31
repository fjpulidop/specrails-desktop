/**
 * Long-transcript harness: a synthetic 5 000-row mission opened in the real
 * AgentChatProvider + conversation view. Measures what the person feels on a
 * very long mission: time until the newest reply is on screen, rows mounted,
 * markdown parses during the open and per streamed frame, and main-thread lag.
 *
 * jsdom-relative numbers (React work, not paint): compare before/after on the
 * same machine. PERF_OUT=<file.json> dumps the metrics.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEffect, type ReactNode } from 'react'
import { render, cleanup } from '@testing-library/react'
import { writeFileSync } from 'node:fs'

const wsHandlers = new Map<string, (msg: unknown) => void>()
const wsHandler = (msg: unknown) => { for (const fn of [...wsHandlers.values()]) fn(msg) }
vi.mock('../../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({
    registerHandler: (id: string, fn: (m: unknown) => void) => { wsHandlers.set(id, fn) },
    unregisterHandler: (id: string) => { wsHandlers.delete(id) },
    connectionStatus: 'connected',
  }),
}))
vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ projects: [], activeProjectId: null, setActiveProjectId: vi.fn() }),
}))
vi.mock('../../../../context/UiModeContext', () => ({
  useUiMode: () => ({ uiMode: 'agent', setUiMode: vi.fn(), toggleUiMode: vi.fn() }),
}))
vi.mock('../../../providers/hooks/useAvailableProviders', () => ({
  useAvailableProviders: () => ({ available: { claude: true }, availableIds: ['claude'], issues: {}, launchDescriptors: {}, loading: false }),
}))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }) }))

const markdownRenders = vi.hoisted(() => ({ count: 0 }))
vi.mock('react-markdown', async (orig) => {
  const actual = await orig<typeof import('react-markdown')>()
  const Real = actual.default
  return { ...actual, default: (props: Parameters<typeof Real>[0]) => { markdownRenders.count++; return Real(props) } }
})

const ROWS = 5000
const { CONV, transcript } = vi.hoisted(() => {
  const CONV = {
    id: 'long', title: 'Long mission', provider: 'claude', model: null, session_id: null, pinned_project_id: null,
    created_at: '', updated_at: '', archivedAt: null, reasoning_effort: null,
  }
  const transcript = (n: number) => Array.from({ length: n }, (_, i) => ({
    id: `long-m${i}`, conversation_id: 'long', role: (i % 2 ? 'assistant' : 'user') as 'assistant' | 'user',
    content: i % 2
      ? `## Step ${i}\n\nI changed **three files** and ran the suite.\n\n- item one\n- item two with \`code\`\n\n\`\`\`ts\nconst x = ${i}\n\`\`\`\n\nDone ${i}.`
      : `Please continue with step ${i}`,
    created_at: '2026-12-01T10:00:00.000Z',
  }))
  return { CONV, transcript }
})
vi.mock('../../lib/agent-api', async (orig) => {
  const actual = await orig<typeof import('../../lib/agent-api')>()
  return {
    ...actual,
    listAgentConversations: vi.fn(async () => [CONV]),
    getAgentConversation: vi.fn(async () => ({ conversation: CONV, messages: transcript(ROWS) })),
    listAgentAttachments: vi.fn(async () => []),
    getMcpStatus: vi.fn(async () => ({ enabled: true, running: true })),
    getAvailableProviders: vi.fn(async () => ({ any: true, installed: ['claude'] })),
    getAgentActiveTurns: vi.fn(async () => ({ snapshotVersion: 1, capturedAt: new Date().toISOString(), turns: [] })),
    getMissionSubagents: vi.fn(async () => ({ subagents: [], session: null })),
    getAgentModels: vi.fn(async () => ({ models: [], supportsImageInput: true, customModelAliases: false, efforts: [] })),
  }
})

import { AgentChatProvider, useAgentChat } from '../../context/AgentChatContext'
import { AgentConversationView } from '../AgentConversationView'
import { turnEvents } from '../../lib/__tests__/turn-events'

function lagSampler() {
  const lags: number[] = []
  let last = performance.now()
  const timer = setInterval(() => { const now = performance.now(); lags.push(Math.max(0, now - last - 4)); last = now }, 4)
  return {
    stop() {
      clearInterval(timer)
      const sorted = [...lags].sort((a, b) => a - b)
      return { blockedMs: Math.round(lags.reduce((a, b) => a + b, 0)), p95Ms: Math.round(sorted[Math.floor(sorted.length * 0.95)] ?? 0), maxMs: Math.round(sorted[sorted.length - 1] ?? 0) }
    },
  }
}

let chatApi: ReturnType<typeof useAgentChat> | null = null
function Capture() {
  const chat = useAgentChat()
  useEffect(() => { chatApi = chat })
  return null
}
function Shell({ children }: { children: ReactNode }) {
  return <AgentChatProvider><Capture />{children}</AgentChatProvider>
}
const tick = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(cond: () => boolean, timeout = 120_000) {
  const t0 = performance.now()
  while (!cond()) {
    if (performance.now() - t0 > timeout) throw new Error('timeout')
    await tick(5)
  }
}
const mountedRows = () => document.querySelectorAll('[data-mission-message]').length
const metrics: Record<string, unknown> = {}

describe('long transcript (5 000 rows)', () => {
  beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false })
  afterAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    // eslint-disable-next-line no-console
    console.log('PERF_METRICS', JSON.stringify(metrics, null, 2))
    if (process.env.PERF_OUT) writeFileSync(process.env.PERF_OUT, JSON.stringify(metrics, null, 2))
  })
  beforeEach(() => { cleanup(); chatApi = null; wsHandlers.clear(); markdownRenders.count = 0 })

  it('opens with a bounded number of mounted rows and streams without touching them', async () => {
    render(<Shell><AgentConversationView variant="inline" /></Shell>)
    await until(() => chatApi !== null)
    await chatApi!.refreshConversations()
    const lag = lagSampler()
    const t0 = performance.now()
    void chatApi!.selectConversation('long')
    await until(() => document.body.textContent?.includes(`Done ${ROWS - 1}.`) === true)
    const firstPaint = performance.now() - t0
    // Let any backfill finish: the settled DOM is what scrolling has to carry.
    // Settled = the mounted rows and the markdown parses stopped changing for 2 s.
    let last = ''
    let stableSince = performance.now()
    while (performance.now() - stableSince < 2000) {
      await tick(100)
      const now = `${mountedRows()}:${markdownRenders.count}`
      if (now !== last) { last = now; stableSince = performance.now() }
    }
    const settledMs = performance.now() - t0 - 2000
    const openLag = lag.stop()
    const openParses = markdownRenders.count
    const rows = mountedRows()

    markdownRenders.count = 0
    const streamLag = lagSampler()
    const FRAMES = 40
    const turn = turnEvents(wsHandler, 'long')
    for (let i = 0; i < FRAMES; i++) {
      turn.say(`word${i} `)
      await tick(16)
    }
    await tick(300)
    metrics.longTranscript = {
      rows: ROWS,
      timeToNewestReplyMs: Math.round(firstPaint),
      timeToSettledMs: Math.round(settledMs),
      mountedRows: rows,
      openMarkdownParses: openParses,
      openLag,
      streamFrames: FRAMES,
      streamMarkdownParses: markdownRenders.count,
      streamLag: streamLag.stop(),
    }
    expect(document.body.textContent).toContain('word0')
    // A 5 000-row mission must not mount (or parse) every row.
    expect(rows).toBeLessThan(200)
    expect(openParses).toBeLessThan(400)
    expect(markdownRenders.count).toBeLessThan(FRAMES * 3)
  }, 300_000)
})
