import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MobileSigningHelp } from '../MobileSigningHelp'
import { parseRunSigning, type RunSigning } from '../../lib/mobile-signing'

const SIGNING: RunSigning = {
  config: 'debug', file: 'keystore.properties', exists: false, readsEnv: true, keystoreMissing: false, temporary: true, doc: { file: 'README.md', line: 19 },
  keys: [{ role: 'storeFile', name: 'signing.store.file' }, { role: 'storePassword', name: 'signing.store.password' }, { role: 'keyAlias', name: 'signing.key.alias' }, { role: 'keyPassword', name: 'signing.key.password' }],
}

let native = false
const pick = vi.fn(async (..._args: unknown[]): Promise<string | null> => '/Users/me/keys/team.keystore')
vi.mock('../../../../lib/tauri-shell', () => ({ isTauri: () => native }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: (...args: unknown[]) => pick(...args) }))

const calls: Array<{ url: string; body: Record<string, unknown> }> = []
let answer: (url: string) => Response
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
beforeEach(() => {
  calls.length = 0
  answer = (url) => (url.endsWith('/signing') ? json({ ok: true, files: 1 }) : json({ runId: 'r2' }, 202))
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) }); return answer(String(url)) }))
})
afterEach(() => { vi.unstubAllGlobals() })

describe('MobileSigningHelp', () => {
  it('[spec:android-signing-diagnosis/missing-signing-file] says which file the build reads and where the project documents it', () => {
    render(<MobileSigningHelp projectId="p1" runId="r1" signing={SIGNING} />)
    const help = screen.getByTestId('mobile-signing-help')
    expect(help).toHaveTextContent('The build reads its signing from keystore.properties, which this working copy does not have. README.md (line 19) says where to get it.')
    expect(help).toHaveTextContent('The app gets another signature than your team\'s')
  })

  it('[spec:android-signing-diagnosis/guided-signing-setup] sends the form once, then runs again, and keeps no password', async () => {
    const onRestarted = vi.fn()
    render(<MobileSigningHelp projectId="p1" runId="r1" signing={SIGNING} onRestarted={onRestarted} />)
    fireEvent.click(screen.getByTestId('mobile-signing-set-up'))
    // Each field names the key the build script reads.
    expect(screen.getByTestId('mobile-signing-form')).toHaveTextContent('signing.store.file')
    expect(screen.getByTestId('mobile-signing-storePassword')).toHaveAttribute('type', 'password')
    fireEvent.change(screen.getByTestId('mobile-signing-keystorePath'), { target: { value: '/k/team.keystore' } })
    fireEvent.change(screen.getByTestId('mobile-signing-keyAlias'), { target: { value: 'team' } })
    fireEvent.change(screen.getByTestId('mobile-signing-storePassword'), { target: { value: 'hunter2' } })
    fireEvent.click(screen.getByTestId('mobile-signing-save'))
    await waitFor(() => expect(onRestarted).toHaveBeenCalledWith('r2'))
    expect(calls.map((call) => call.url.replace(/^.*\/mobile-test/, ''))).toEqual(['/runs/r1/signing', '/runs/r1/again'])
    expect(calls[0]!.body).toEqual({ keystorePath: '/k/team.keystore', storePassword: 'hunter2', keyAlias: 'team', keyPassword: '' })
    expect(calls[1]!.body).toEqual({})
    expect(screen.getByTestId('mobile-signing-help')).toHaveAttribute('data-state', 'restarted')
    expect(document.body.innerHTML).not.toContain('hunter2')
  })

  it('[spec:android-signing-diagnosis/guided-signing-setup] picks the keystore with the Mac\'s file panel in the desktop app, and only there', async () => {
    const { unmount } = render(<MobileSigningHelp projectId="p1" runId="r1" signing={SIGNING} />)
    fireEvent.click(screen.getByTestId('mobile-signing-set-up'))
    expect(screen.queryByTestId('mobile-signing-browse')).not.toBeInTheDocument()
    unmount()
    native = true
    try {
      render(<MobileSigningHelp projectId="p1" runId="r1" signing={SIGNING} />)
      fireEvent.click(screen.getByTestId('mobile-signing-set-up'))
      fireEvent.click(screen.getByTestId('mobile-signing-browse'))
      await waitFor(() => expect(screen.getByTestId('mobile-signing-keystorePath')).toHaveValue('/Users/me/keys/team.keystore'))
      expect(pick).toHaveBeenCalledWith({ directory: false, multiple: false, title: 'Choose the keystore file' })
      // Cancelled: what was there stays.
      pick.mockResolvedValueOnce(null)
      fireEvent.click(screen.getByTestId('mobile-signing-browse'))
      await waitFor(() => expect(pick).toHaveBeenCalledTimes(2))
      expect(screen.getByTestId('mobile-signing-keystorePath')).toHaveValue('/Users/me/keys/team.keystore')
    } finally { native = false }
  })

  it('keeps the form and says why when the keystore does not open', async () => {
    answer = (url) => (url.endsWith('/signing') ? json({ error: 'The keystore does not open with that password.', code: 'wrong_password' }, 400) : json({ runId: 'r2' }, 202))
    render(<MobileSigningHelp projectId="p1" runId="r1" signing={SIGNING} />)
    fireEvent.click(screen.getByTestId('mobile-signing-set-up'))
    fireEvent.change(screen.getByTestId('mobile-signing-keystorePath'), { target: { value: '/k' } })
    fireEvent.change(screen.getByTestId('mobile-signing-keyAlias'), { target: { value: 'a' } })
    fireEvent.change(screen.getByTestId('mobile-signing-storePassword'), { target: { value: 'x' } })
    fireEvent.click(screen.getByTestId('mobile-signing-save'))
    expect(await screen.findByRole('alert')).toHaveTextContent('The keystore does not open with that password.')
    expect(screen.getByTestId('mobile-signing-form')).toBeInTheDocument()
    expect(calls).toHaveLength(1)
  })

  it('[spec:android-signing-diagnosis/temporary-signing-key] runs with the temporary key only on that click, and plainly again otherwise', async () => {
    const restart = vi.fn(async () => 'r9')
    const { unmount } = render(<MobileSigningHelp projectId="p1" runId="r1" signing={SIGNING} restart={restart} />)
    fireEvent.click(screen.getByTestId('mobile-signing-temporary'))
    await waitFor(() => expect(restart).toHaveBeenCalledWith({ temporarySigning: true }))
    unmount()
    render(<MobileSigningHelp projectId="p1" runId="r1" signing={SIGNING} />)
    fireEvent.click(screen.getByTestId('mobile-signing-again'))
    await waitFor(() => expect(calls.at(-1)).toEqual({ url: expect.stringContaining('/mobile-test/runs/r1/again'), body: {} }))
  })

  it('offers only what applies: no form when the file exists, no temporary key when it cannot stand in', () => {
    render(<MobileSigningHelp projectId="p1" runId="r1" signing={{ ...SIGNING, exists: true, keystoreMissing: true, temporary: false, doc: null }} />)
    expect(screen.getByTestId('mobile-signing-help')).toHaveTextContent('keystore.properties points to a keystore that is not on this Mac.')
    expect(screen.queryByTestId('mobile-signing-set-up')).not.toBeInTheDocument()
    expect(screen.queryByTestId('mobile-signing-temporary')).not.toBeInTheDocument()
    expect(screen.getByTestId('mobile-signing-again')).toBeInTheDocument()
    expect(parseRunSigning({ config: 'debug', file: 'k.properties', keys: [{ role: 'storeFile', name: 'a.b' }, { role: 1 }], secret: 'x' })).toEqual({ config: 'debug', file: 'k.properties', exists: false, readsEnv: false, keystoreMissing: false, temporary: false, keys: [{ role: 'storeFile', name: 'a.b' }], doc: null })
    expect(parseRunSigning(null)).toBeNull()
    expect(parseRunSigning({ config: 'debug' })).toBeNull()
  })
})
