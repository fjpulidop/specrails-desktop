import { describe, expect, it } from 'vitest'
import { spawnInhibitor } from '../adapters/process'

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }
const exited = (child: ReturnType<typeof spawnInhibitor>) => new Promise<{ code: number | null; signal: string | null; error?: string }>((resolve) => child.onExit(resolve))

describe('the real assertion child', () => {
  it('ends when its pipe closes: stop() leaves no process behind', async () => {
    const child = spawnInhibitor({ command: process.execPath, args: ['-e', 'process.stdin.resume()'], stdinTied: true, prevents: 'test' })
    expect(child.pid).toBeGreaterThan(0)
    expect(alive(child.pid!)).toBe(true)
    const done = exited(child)
    child.stop()
    child.stop()
    await done
    expect(alive(child.pid!)).toBe(false)
  })

  it('ends a child that is not tied to a pipe by signal', async () => {
    const child = spawnInhibitor({ command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], stdinTied: false, prevents: 'test' })
    const done = exited(child)
    child.stop()
    const detail = await done
    expect(detail.code === null || typeof detail.code === 'number').toBe(true)
    expect(alive(child.pid!)).toBe(false)
  })

  it('reports a helper that does not exist as an exit with its error, never a throw', async () => {
    const child = spawnInhibitor({ command: '/nonexistent/specrails-keep-awake', args: [], stdinTied: true, prevents: 'test' })
    const detail = await exited(child)
    expect(detail.error).toMatch(/ENOENT/)
    expect(() => child.stop()).not.toThrow()
  })

  it('reports a helper that exits by itself', async () => {
    const child = spawnInhibitor({ command: process.execPath, args: ['-e', 'process.exit(3)'], stdinTied: false, prevents: 'test' })
    expect(await exited(child)).toMatchObject({ code: 3 })
  })
})
