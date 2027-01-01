// The daily limit of the whole app is used up in the evening. The app says that it comes back at the midnight of another
// place, and whoever waited for that hour finds that it came back before, or that it has not yet.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setDesktopSetting } from '../../../../desktop-db'
import { ProjectRegistry } from '../../../../project-registry'

let home: string, registry: ProjectRegistry, before: { zone?: string; home?: string }
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-limit-'))
  before = { zone: process.env.TZ, home: process.env.SPECRAILS_REGISTRY_HOME }
  process.env.SPECRAILS_REGISTRY_HOME = home
  vi.spyOn(os, 'homedir').mockReturnValue(home)
  registry = new ProjectRegistry(() => {}, ':memory:')
})
afterEach(() => {
  registry.shutdown()
  vi.restoreAllMocks()
  if (before.zone === undefined) delete process.env.TZ; else process.env.TZ = before.zone
  if (before.home === undefined) delete process.env.SPECRAILS_REGISTRY_HOME; else process.env.SPECRAILS_REGISTRY_HOME = before.home
  fs.rmSync(home, { recursive: true, force: true })
})

/** Whether the app may spend at a moment, and when it says that it may again. */
const limitAt = (at: Date) => registry.desktopCapStatuses(at).find(cap => cap.period === 'day')!

describe('the daily limit of the whole app', () => {
  it.each([['Europe/Madrid', '2026-12-25T21:00:00.000Z'], ['America/Los_Angeles', '2026-12-25T23:30:00.000Z'], ['Asia/Tokyo', '2026-12-25T13:00:00.000Z']])('in %s comes back at the hour the app says', (zone, now) => {
    process.env.TZ = zone
    setDesktopSetting(registry.desktopDb, 'desktop_daily_budget_usd', '5')
    registry.desktopDb.prepare("INSERT INTO agent_invocations (id, provider, surface, status, started_at, finished_at, total_cost_usd) VALUES ('i1', 'claude', 'flow', 'completed', ?, ?, 6)").run(now, now)
    const evening = limitAt(new Date(Date.parse(now) + 60_000)), said = Date.parse(evening.resetsAt!)
    expect(evening.exhausted).toBe(true)
    expect([limitAt(new Date(said - 1_000)).exhausted, limitAt(new Date(said)).exhausted]).toEqual([true, false])
  })
})
