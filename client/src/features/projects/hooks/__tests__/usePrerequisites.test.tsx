import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { usePrerequisites, __resetPrerequisitesCacheForTest } from '../usePrerequisites'

const goodStatus = {
  ok: true,
  platform: 'darwin' as const,
  prerequisites: [
    { key: 'node', label: 'Node.js', command: 'node', required: true, installed: true, version: 'v20.0.0', minVersion: '18.0.0', meetsMinimum: true, installUrl: '', installHint: '' },
  ],
  missingRequired: [],
}

describe('usePrerequisites', () => {
  beforeEach(() => {
    __resetPrerequisitesCacheForTest()
  })

  it('fetches on first mount and exposes the status', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => goodStatus })
    global.fetch = fetchMock as unknown as typeof fetch

    const { result } = renderHook(() => usePrerequisites())

    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.status).toEqual(goodStatus)
    expect(result.current.error).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reuses the cached value when re-rendered within 60 s', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => goodStatus })
    global.fetch = fetchMock as unknown as typeof fetch

    const { result: r1, unmount: u1 } = renderHook(() => usePrerequisites())
    await waitFor(() => expect(r1.current.isLoading).toBe(false))
    u1()

    const { result: r2 } = renderHook(() => usePrerequisites())
    expect(r2.current.status).toEqual(goodStatus)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('recheck() asks the server to probe again and keeps the last status shown meanwhile', async () => {
    const second = { ...goodStatus, ok: false, missingRequired: [goodStatus.prerequisites[0]] }
    let answer: (value: unknown) => void = () => {}
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => goodStatus })
      .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
    global.fetch = fetchMock as unknown as typeof fetch

    const { result } = renderHook(() => usePrerequisites())
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.status?.ok).toBe(true)

    let rechecking: Promise<void> = Promise.resolve()
    act(() => { rechecking = result.current.recheck() })
    await waitFor(() => expect(result.current.isLoading).toBe(true))
    expect(result.current.status?.ok).toBe(true) // still shown while the probe runs
    expect(fetchMock.mock.calls[1]?.[0]).toMatch(/\/api\/setup-prerequisites\?refresh=1$/)
    await act(async () => {
      answer({ ok: true, json: async () => second })
      await rechecking
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result.current.status?.ok).toBe(false)
    expect(result.current.isLoading).toBe(false)
  })

  it('reads nothing while its surface is closed, and reads on opening', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => goodStatus })
    global.fetch = fetchMock as unknown as typeof fetch
    const { result, rerender } = renderHook(({ open }) => usePrerequisites({ enabled: open }), { initialProps: { open: false } })
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.current.isLoading).toBe(false)
    rerender({ open: true })
    await waitFor(() => expect(result.current.status).toEqual(goodStatus))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('surfaces a fetch error when the response is not ok', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
    global.fetch = fetchMock as unknown as typeof fetch

    const { result } = renderHook(() => usePrerequisites())

    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.error).not.toBeNull()
    expect(result.current.status).toBeNull()
  })

  it('on window focus, probes again only a status that reports something missing, and only while open', async () => {
    const missing = { ...goodStatus, ok: false, missingRequired: [goodStatus.prerequisites[0]] }
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => missing })
      .mockResolvedValue({ ok: true, json: async () => goodStatus })
    global.fetch = fetchMock as unknown as typeof fetch
    const { result, unmount } = renderHook(() => usePrerequisites())
    await waitFor(() => expect(result.current.status?.ok).toBe(false))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    // The person may have just installed the tool: the server probes again.
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => expect(result.current.status?.ok).toBe(true))
    expect(fetchMock.mock.calls[1]?.[0]).toMatch(/\?refresh=1$/)
    // Complete and recent: nothing to read again.
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    unmount()
    // Never probe for a closed dialog.
    __resetPrerequisitesCacheForTest()
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
