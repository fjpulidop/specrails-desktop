import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import i18n, { LANGUAGE_IDS, loadLanguage } from '../../lib/i18n'

const invokeMock = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}))

import { serverStoppedTexts, useHostTexts } from '../useHostTexts'

describe('useHostTexts', () => {
  beforeEach(() => {
    invokeMock.mockReset()
    invokeMock.mockResolvedValue(undefined)
  })

  afterEach(() => {
    // Clean up the Tauri runtime flag between cases.
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
  })

  it('no-ops outside the Tauri runtime', () => {
    renderHook(() => useHostTexts())
    expect(invokeMock).not.toHaveBeenCalled()
  })

  it('gives the tray and the dialog of a stopped server their words, and the language to keep, when running under Tauri', async () => {
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    renderHook(() => useHostTexts())
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('set_tray_labels', {
      open: 'Open',
      exit: 'Exit',
      quit: expect.objectContaining({ cancel: 'Cancel', exit: 'Exit' }),
    }))
    expect(invokeMock).toHaveBeenCalledWith('set_server_stopped_texts', { texts: expect.objectContaining({ title: 'The local server stopped', retry: 'Try again', close: 'Close' }) })
    expect(invokeMock).toHaveBeenCalledWith('set_host_language', { language: 'en' })
  })

  it('gives each though the host does not know another (older host without the command)', async () => {
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    invokeMock.mockRejectedValue(new Error('command not found'))
    expect(() => renderHook(() => useHostTexts())).not.toThrow()
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(3))
  })
})

it('has in the host the words of every language of the app', () => {
  const host = fs.readFileSync(path.resolve(__dirname, '../../../../src-tauri/src/host_words.rs'), 'utf8')
  expect([...host.matchAll(/\("(\w+)", include_str!\("[^"]*\/locales\/(\w+)\/diagnostics\.json"\)\)/g)].map(([, id, folder]) => [id, folder])).toEqual(LANGUAGE_IDS.map((id) => [id, id]))
})

describe('the dialog of a local server that stays stopped', () => {
  it.each(LANGUAGE_IDS)('%s: names its own button and the way to a report, and leaves its places for what the host knows', async lang => {
    await loadLanguage(lang)
    const t = i18n.getFixedT(lang, 'diagnostics'), texts = serverStoppedTexts(t)
    expect(texts.message).toContain(texts.retry)
    expect(texts.message).toContain(t('report.title'))
    const places = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(([, name]) => name).sort()
    expect(Object.fromEntries(Object.entries(texts).map(([name, text]) => [name, places(text)]))).toEqual({
      title: [], message: ['exit', 'logs'], retry: [], close: [], failed: ['error', 'logs'], exitCode: ['code'], signal: ['signal'], unknownCause: [],
    })
  })

  it('says in English what the host says before a window has given it anything', () => {
    const host = fs.readFileSync(path.resolve(__dirname, '../../../../src-tauri/src/sidecar_supervisor.rs'), 'utf8')
    for (const text of Object.values(serverStoppedTexts(i18n.getFixedT('en', 'diagnostics')))) expect(host).toContain(`${JSON.stringify(text)}.into()`)
  })
})
