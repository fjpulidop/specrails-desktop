import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '../../../../test-utils'
import { MobileAppDebugDialog } from '../MobileAppDebugDialog'

const MB = 1024 * 1024
const perf = {
  summary: { samples: 3, cpu: { now: 12.5, average: 8, peak: 40 }, memory: { now: 120 * MB, peak: 150 * MB, start: 100 * MB }, memoryGrowthPerMinute: 3 * MB, restarts: 0 },
  samples: [{ t: 1, pid: 7, cpu: null, memory: 100 * MB }, { t: 2001, pid: 7, cpu: 40, memory: 150 * MB }, { t: 4001, pid: 7, cpu: 12.5, memory: 120 * MB }],
}
const requests = [
  { id: 'a.1', at: 1_000, url: 'https://api.shop.example/cart', hostOnly: false, status: 200, outcome: 'success', durationMs: 74, requestBytes: 210, responseBytes: 4096, cached: false, error: null },
  { id: 'b.1', at: 2_000, url: null, hostOnly: false, status: null, outcome: 'failure', durationMs: 3, requestBytes: null, responseBytes: null, cached: false, error: 'The Internet connection appears to be offline. (NSURLErrorDomain -1009)' },
]
const urls: string[] = []
beforeEach(() => {
  urls.length = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    urls.push(url.replace(/^.*\/api/, '/api'))
    if (url.includes('/perf')) return new Response(JSON.stringify(perf), { status: 200 })
    if (url.includes('platform=android')) return new Response(JSON.stringify({ error: 'Android apps do not log their requests.', code: 'unsupported', reason: 'android_network' }), { status: 422 })
    return new Response(JSON.stringify({ requests, digest: { total: 2, failed: 1 }, live: true }), { status: 200 })
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe('[spec:mobile-app-debug/app-debug-ui] debug dialog', () => {
  it('shows the app\'s CPU and memory, and warns when memory keeps growing', async () => {
    render(<MobileAppDebugDialog projectId="p1" runId="r1" platforms={['ios']} onClose={() => {}} />)
    expect(await screen.findByTestId('app-debug-cpu')).toHaveTextContent('13%')
    expect(screen.getByTestId('app-debug-cpu')).toHaveTextContent('average 8.0% · peak 40%')
    expect(screen.getByTestId('app-debug-memory')).toHaveTextContent('120 MB')
    expect(screen.getByTestId('app-debug-growth')).toHaveTextContent('~3.0 MB per minute')
    expect(urls[0]).toBe('/api/projects/p1/mobile-test/runs/r1/debug/perf?platform=ios')
  })

  it('lists the requests with failures marked, and says why Android has none', async () => {
    render(<MobileAppDebugDialog projectId="p1" runId="r1" platforms={['ios', 'android']} onClose={() => {}} />)
    fireEvent.click(await screen.findByTestId('app-debug-view-network'))
    const rows = await screen.findAllByTestId('app-debug-request')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveAttribute('data-failed', 'true')
    expect(rows[0]).toHaveTextContent('Internet connection appears to be offline')
    expect(rows[1]).toHaveTextContent('https://api.shop.example/cart')
    expect(rows[1]).toHaveTextContent('74 ms · 4.0 KB')
    fireEvent.click(screen.getByTestId('app-debug-failed-only'))
    await waitFor(() => expect(urls.some((url) => url.includes('failed=1'))).toBe(true))
    fireEvent.click(screen.getByRole('button', { name: 'Android' }))
    expect(await screen.findByTestId('app-debug-problem')).toHaveTextContent('Network Inspector')
  })
})
