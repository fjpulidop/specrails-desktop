import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '../../../../test-utils'
import { isAccountNamed as sameThere, PRIVACY_URL as thePageThere } from '../../../../../../server/modules/cloud-profiles/domain/contract'
import { isAccountNamed, PRIVACY_URL } from '../../lib/account'
import { cloudStore } from '../../lib/cloud-store'
import { cloudView, fakeCloud } from '../../lib/__tests__/cloud-fixtures'
import type { CloudView } from '../../lib/types'

const openExternalUrl = vi.hoisted(() => vi.fn(async () => true))
vi.mock('../../../../lib/tauri-shell', () => ({ openExternalUrl, isTauri: () => false }))
const notifyError = vi.hoisted(() => vi.fn())
vi.mock('../../../../lib/notify-error', () => ({ notifyError }))
const success = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { success } }))
import { AccountCard } from '../AccountCard'

const OUT: Partial<CloudView> = { session: 'out', account: null, computers: [], profiles: [], projects: [] }
const canDelete = (): CloudView => cloudView({ account: { name: 'Ana', canDelete: true } })
const card = (view: CloudView, answer?: Parameters<typeof fakeCloud>[1]) => { const server = fakeCloud(view, answer); render(<AccountCard onCreateCode={vi.fn()} />); return server }
const click = (id: string) => fireEvent.click(screen.getByTestId(id))
const field = () => screen.getByTestId('delete-account-name'), confirm = () => screen.getByTestId('delete-account-confirm')
const type = (value: string) => fireEvent.change(field(), { target: { value } })
afterEach(() => { cleanup(); cloudStore.reset(); vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('deleting the account of the cloud', () => {
  it('is offered only when this computer can', () => {
    card(cloudView())
    expect(screen.queryByTestId('cloud-delete-account')).toBeNull()
    act(() => cloudStore.apply(canDelete()))
    expect(screen.getByTestId('cloud-delete-account')).toBeInTheDocument()
    act(() => cloudStore.apply(cloudView({ session: 'waiting' })))
    expect(screen.queryByTestId('cloud-delete-account')).toBeNull()
  })

  it('says what goes, what stays and for how long, and waits for the name of the person', async () => {
    const server = card(canDelete(), ({ method, path }) => { if (method === 'DELETE' && path === '/account') server.view = cloudView({ ...OUT }); return undefined })
    click('cloud-delete-account')
    const dialog = await screen.findByTestId('delete-account-dialog')
    for (const said of ['Your account is deleted from the cloud, for all your computers and phones', 'What is on each computer stays there', 'It cannot be undone. The daily copies of the server take up to about five weeks to forget it, and the privacy policy says what stays after that.', 'type your GitHub name: Ana']) expect(dialog).toHaveTextContent(said)
    expect(dialog.textContent).not.toMatch(/device/i)
    expect(field()).toHaveFocus()
    for (const other of ['', 'eva', 'ana maria']) { type(other); expect(confirm()).toBeDisabled(); fireEvent.submit(field()) }
    expect(server.calls).toEqual([])
    type(' @ana ')
    fireEvent.click(confirm())
    await waitFor(() => expect(success).toHaveBeenCalledWith('The account is deleted. Your projects stay on this computer.'))
    expect(server.calls).toEqual([{ method: 'DELETE', path: '/account', body: { account: ' @ana ', without: [] } }])
    expect([screen.queryByTestId('delete-account-dialog'), screen.queryByTestId('cloud-sign-in-error'), screen.getByTestId('cloud-sign-in').textContent]).toEqual([null, null, 'Sign in with GitHub'])
    // And it does not come back with the next account.
    act(() => cloudStore.apply(canDelete()))
    expect(screen.queryByTestId('delete-account-dialog')).toBeNull()
  })

  it('names what this computer does not have, and goes on without it only when the name is typed again', async () => {
    const answers = [['Shop', ''], ['Shop', '', 'Notes'], null]
    const server = card(canDelete(), ({ method }) => { const details = method === 'DELETE' ? answers.shift() : null; return details ? { status: 409, body: { error: 'not_all_here', detail: '', details } } : undefined })
    click('cloud-delete-account')
    await screen.findByTestId('delete-account-dialog')
    type('ana'); fireEvent.click(confirm())
    const missing = await screen.findByTestId('delete-account-missing')
    expect(within(missing).getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual(['Shop', 'A profile that does not open on this computer'])
    expect(missing).toHaveTextContent('Nothing was deleted: this computer does not have everything the cloud has.')
    expect(missing).toHaveTextContent('what is missing here will only be on the computers that have it')
    expect([confirm().textContent, field()]).toEqual(['Delete it anyway', expect.objectContaining({ value: '' })])
    expect(confirm()).toBeDisabled()
    await waitFor(() => expect(field()).toHaveFocus())
    // There is more than what they were told of: it is asked again.
    type('ana'); fireEvent.submit(field())
    await waitFor(() => expect(within(missing).getAllByRole('listitem')).toHaveLength(3))
    expect([success.mock.calls, notifyError.mock.calls]).toEqual([[], []])
    type('ana'); fireEvent.click(confirm())
    await waitFor(() => expect(success).toHaveBeenCalled())
    expect(server.calls.map(({ body }) => (body as { without: string[] }).without)).toEqual([[], ['Shop', ''], ['Shop', '', 'Notes']])
  })

  it.each([
    ['offline', 'There is no connection with the cloud. Try again when it is back.'],
    ['slow_down', 'Too much has been asked of the cloud in a short time. Try again in a moment.'],
    ['opening', 'A profile or a project is still being opened on this computer. Try again when it ends.'],
    ['maybe_deleted', 'The cloud did not answer, so it is not known whether the account was deleted. Specrails finds out as soon as it can ask, and you will see it here.'],
  ])('that it could not be done is said, and the question stays: %s', async (error, words) => {
    card(canDelete(), ({ method }) => method === 'DELETE' ? { status: 409, body: { error, detail: '' } } : undefined)
    click('cloud-delete-account')
    await screen.findByTestId('delete-account-dialog')
    type('ana'); fireEvent.click(confirm())
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(words, expect.anything()))
    expect([field(), success.mock.calls]).toEqual([expect.objectContaining({ value: 'ana' }), []])
  })
})

describe('signing in', () => {
  it.each([
    ['no_room', 'Specrails Cloud is full for now. You can go on using Specrails on this computer, and try again later.'],
    ['blocked', 'This GitHub account cannot use Specrails Cloud.'],
    ['slow_down', 'Too many attempts in a short time. Try again in a moment.'],
    ['signed_out', 'it may have been removed on another one, or the account may have been deleted. Everything it had is still here'],
  ] as const)('says why this computer is out: %s', (signInError, words) => {
    card(cloudView({ ...OUT, signInError }))
    expect(screen.getByTestId('cloud-sign-in-error')).toHaveTextContent(words)
    expect(screen.getByTestId('cloud-sign-in')).toBeEnabled()
  })

  it('has the privacy notice next to it, which opens in the browser', async () => {
    card(cloudView({ ...OUT }))
    click('cloud-privacy')
    expect(openExternalUrl).toHaveBeenCalledWith('https://specrails.dev/privacy')
    openExternalUrl.mockResolvedValueOnce(false)
    click('cloud-privacy')
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('The browser could not be opened. Check that this computer has a default one and try again.'))
    act(() => cloudStore.apply(cloudView()))
    expect(screen.queryByTestId('cloud-privacy')).toBeNull()
  })
})

it('takes the name of the account as the server does', () => {
  expect(PRIVACY_URL).toBe(thePageThere)
  for (const [typed, name] of [['ana', 'Ana'], ['@ANA ', 'ana'], ['', 'ana'], ['', ''], ['@', ''], ['anna', 'ana'], ['@@ana', 'ana']] as const) expect(isAccountNamed(typed, name), `${typed} ${name}`).toBe(sameThere(typed, name))
})
