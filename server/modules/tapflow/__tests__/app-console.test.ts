import { describe, expect, it, vi } from 'vitest'
import { consoleLines, isNSLogEcho } from '../app-logs'
import { createAppLogsService } from '../adapters/app-logs-service'
import { deviceControlPlan } from '../device-controls'

describe('[spec:mobile-app-logs/console-capture] print() on iOS', () => {
  it('reads appended console text line by line, keeping a partial line for the next read', () => {
    const first = consoleLines('', 'probe print: launched\nprobe print: heart')
    expect(first).toEqual({ lines: ['probe print: launched'], rest: 'probe print: heart' })
    expect(consoleLines(first.rest, 'beat 1\n\n')).toEqual({ lines: ['probe print: heartbeat 1'], rest: '' })
  })

  it('leaves out NSLog\'s stderr echo (already in the unified log)', () => {
    expect(isNSLogEcho('2026-11-29 17:25:27.967 Probe[94848:270151264] probe NSLog: launched')).toBe(true)
    expect(isNSLogEcho('Fatal error: Index out of range')).toBe(false)
    expect(consoleLines('', '2026-11-29 17:25:27.967 Probe[94848:270151264] hi\nwarning: x\n').lines).toEqual(['warning: x'])
  })

  it('is a device control on iOS and says Android needs none', () => {
    expect(deviceControlPlan('ios', { action: 'capture_console' }, { id: 'U1', appId: 'a' })).toMatchObject({ ok: true, steps: [] })
    expect(deviceControlPlan('android', { action: 'capture_console' }, { id: 'e', appId: 'a' })).toMatchObject({ ok: false, code: 'android_console' })
  })

  it('captures only a live session of the project', async () => {
    const meta = { sessionId: 's1', projectId: 'p1', deviceId: 'U1', endedAt: null } as never
    const captureConsole = vi.fn(async () => ({ ok: true as const }))
    const service = createAppLogsService({ meta: () => meta, read: () => null, captureConsole }, '/nonexistent')
    expect(await service.captureConsole('p2', 's1')).toMatchObject({ ok: false, status: 404 })
    expect(await service.captureConsole('p1', 's1')).toEqual({ ok: true, value: { capturing: true } })
    expect(captureConsole).toHaveBeenCalledWith('U1')
    const ended = createAppLogsService({ meta: () => ({ ...(meta as object), endedAt: 5 }) as never, read: () => null, captureConsole }, '/nonexistent')
    expect(await ended.captureConsole('p1', 's1')).toMatchObject({ ok: false, status: 409 })
  })
})
