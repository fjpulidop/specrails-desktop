import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AgentAttachment } from '../../lib/agent-api'
import cases from '../../lib/__tests__/written-picture-cases.json'

const { fetchAgentAttachmentBlob, fetchPictureElsewhere } = vi.hoisted(() => ({ fetchAgentAttachmentBlob: vi.fn(), fetchPictureElsewhere: vi.fn() }))
vi.mock('../../lib/agent-api', async (importOriginal) => ({ ...await importOriginal<typeof import('../../lib/agent-api')>(), fetchAgentAttachmentBlob, fetchPictureElsewhere }))
vi.mock('../../../browser/context/WebViewModalContext', () => ({ useWebViewModal: () => ({ openWebView: vi.fn(), canOpenWebView: false }) }))

import { AgentMessage, MissionMarkdown } from '../AgentMessage'

const picture = (id: string, writtenAs?: string): AgentAttachment => ({ id, filename: `${id}.png`, storedName: id, mimeType: 'image/png', size: 2048, addedAt: '', ...(writtenAs ? { writtenAs } : {}) })
const said = (content: string, attachments: AgentAttachment[] = [], streaming = false) => <AgentMessage role="assistant" conversationId="c1" messageId="m1" content={content} attachments={attachments} streaming={streaming} />
const asked = () => fetchAgentAttachmentBlob.mock.calls.map(([, id]) => id)

beforeEach(() => {
  fetchAgentAttachmentBlob.mockReset().mockImplementation(async (_conversation: string, id: string) => new Blob([id], { type: 'image/png' }))
  fetchPictureElsewhere.mockReset().mockRejectedValue(new Error('not_there'))
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:picture') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
})
afterEach(() => { vi.restoreAllMocks() })

describe('the pictures that a text shows', () => {
  // The files of every case, so that one that is only named in the text would be seen too.
  const all = [...new Set(cases.texts.flatMap(({ text, shows }) => [...shows, ...[...text.matchAll(/[\w/-]+\.png/g)].map(([path]) => path)]))].map((path) => picture(`of ${path}`, path))

  it.each(cases.texts)('$of', async ({ text, shows }) => {
    const { container } = render(said(text, all))
    expect([...new Set(asked())]).toEqual(shows.map((path) => `of ${path}`))
    await waitFor(() => expect(container.querySelector('.animate-pulse')).toBeNull())
    // The page itself asks for none: neither for a path nor for an address of the internet.
    expect([...container.querySelectorAll('img')].every((one) => one.getAttribute('src') === 'blob:picture')).toBe(true)
    expect(screen.queryByTestId('agent-reply-images')).toBeNull()
  })

  it('are opened whole, by their words', async () => {
    const user = userEvent.setup()
    render(said('![The sign-in page](docs/a.png)', [picture('a', 'docs/a.png')]))
    await user.click(await screen.findByRole('button', { name: 'Preview The sign-in page' }))
    expect(await screen.findByRole('dialog', { name: 'a.png' })).toHaveTextContent('2.0 KB')
    expect(fetchAgentAttachmentBlob).toHaveBeenCalledTimes(1)
  })

  it('inside a link are the link: pressing them follows it', async () => {
    render(said('[![The page](docs/a.png)](https://example.com/page)', [picture('a', 'docs/a.png')]))
    const link = await screen.findByRole('link', { name: 'The page' })
    expect(link).toHaveAttribute('href', 'https://example.com/page')
    expect(link.querySelector('button')).toBeNull()
  })

  it('have their place from the start, with their name in it until they come', async () => {
    let come = (_blob: Blob) => {}
    fetchAgentAttachmentBlob.mockImplementation(() => new Promise<Blob>((resolve) => { come = resolve }))
    const { container } = render(said('Look: ![The page](docs/a.png)', [picture('a', 'docs/a.png')], true))
    const button = screen.getByRole('button', { name: 'Preview The page' }), before = button.className
    expect(before).toMatch(/\bh-60\b/)
    expect(button).toHaveTextContent('The page')
    come(new Blob(['a']))
    await waitFor(() => expect(container.querySelector('img')).toHaveAttribute('alt', 'The page'))
    expect(button.className).toBe(before)
  })

  it('that are not there say their name, and take no more place than it', async () => {
    render(said('The one of ![The page](docs/a.png) and the one of ![](docs/b.png) are old'))
    await waitFor(() => expect(screen.getAllByTestId('picture-not-here')).toHaveLength(2))
    expect(screen.getAllByTestId('picture-not-here').map((one) => one.textContent)).toEqual(['The page · a.pngThe page · a.png: this picture is not here', 'b.pngb.png: this picture is not here'])
    expect(fetchAgentAttachmentBlob).not.toHaveBeenCalled()
  })

  it.each([[false], [true]])('beside a link to an attached file, which is only its words (being written: %s)', async (streaming) => {
    const { container } = render(said('![The car](attachment:a-1)\n\nThe wheel [in the sun](attachment:b-2) and [![The shade](attachment:c-3)](attachment:c-3).', [], streaming))
    await waitFor(() => expect(container).toHaveTextContent('The wheel in the sun and'))
    expect(screen.queryByRole('link')).toBeNull()
    // Neither does the page ask for the picture that was inside a link.
    expect(container.querySelector('img')).toBeNull()
  })

  it('of the internet are a link that nobody has followed', () => {
    const { container } = render(said('![Logo](https://example.com/logo.png)'))
    expect(screen.getByRole('link', { name: 'Logo' })).toHaveAttribute('href', 'https://example.com/logo.png')
    expect(container.querySelector('img')).toBeNull()
  })

  it('say their name in a text that is of no message', () => {
    const { container } = render(<MissionMarkdown text={'![The page](docs/a.png) and ![Logo](https://example.com/logo.png)'} />)
    expect(screen.getByTestId('picture-not-here')).toHaveTextContent('The page · a.png')
    expect(screen.getByRole('link', { name: 'Logo' })).toHaveAttribute('target', '_blank')
    expect(container.querySelector('img')).toBeNull()
  })
})

describe('the pictures that the person attached', () => {
  const sent = (attachments: AgentAttachment[]) => <AgentMessage role="user" conversationId="c1" content="Like this" attachments={attachments} />

  it('are seen in their message, each in a place of its own size from the start', async () => {
    let come = (_blob: Blob) => {}
    fetchAgentAttachmentBlob.mockImplementation(() => new Promise<Blob>((resolve) => { come = resolve }))
    const { container } = render(sent([picture('a')]))
    const button = screen.getByRole('button', { name: 'Preview a.png' })
    expect(button).toHaveTextContent('a.png')
    const before = button.className
    expect(before).toMatch(/\bh-24\b.*\bw-32\b/)
    come(new Blob(['a']))
    await waitFor(() => expect(container.querySelector('img')).toHaveAttribute('src', 'blob:picture'))
    expect(button.className).toBe(before)
  })

  it('are opened whole without asking for them again, and the focus goes back to them', async () => {
    const user = userEvent.setup()
    const { container } = render(sent([picture('a')]))
    await waitFor(() => expect(container.querySelector('img')).toBeTruthy())
    const button = screen.getByRole('button', { name: 'Preview a.png' })
    await user.click(button)
    expect((await screen.findByRole('dialog', { name: 'a.png' })).querySelector('img')).toHaveAttribute('src', 'blob:picture')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(button).toHaveFocus())
    expect(fetchAgentAttachmentBlob).toHaveBeenCalledTimes(1)
  })

  it('that cannot be read say their name there, and why when they are opened', async () => {
    const user = userEvent.setup()
    fetchAgentAttachmentBlob.mockRejectedValue(new Error('gone'))
    render(sent([picture('a'), { ...picture('b'), filename: 'plan.pdf', mimeType: 'application/pdf' }]))
    const button = screen.getByRole('button', { name: 'Preview a.png' })
    await waitFor(() => expect(button.querySelector('.animate-pulse')).toBeNull())
    expect(button).toHaveTextContent('a.png')
    expect(screen.getByRole('button', { name: 'Download plan.pdf' })).toBeInTheDocument()
    await user.click(button)
    expect(await screen.findByRole('dialog')).toHaveTextContent('Could not load attachment: gone')
  })
})

describe('the pictures that are on another computer', () => {
  const FROM_WINDOWS = 'C:/Users/Ana/World 1.png', which = { message: 'm1', name: FROM_WINDOWS, nth: 0 }
  const shown = (streaming = false) => said(`Here: ![The world](<${FROM_WINDOWS}>)`, [], streaming)

  it('are brought small, and whole when they are opened', async () => {
    const user = userEvent.setup()
    fetchPictureElsewhere.mockImplementation(async (_conversation: string, _which: unknown, size: string) => new Blob([size]))
    vi.mocked(URL.createObjectURL).mockReturnValueOnce('blob:small').mockReturnValueOnce('blob:large')
    render(shown())
    await waitFor(() => expect(screen.getByTestId('picture-elsewhere').querySelector('img')).toHaveAttribute('src', 'blob:small'))
    expect(fetchPictureElsewhere.mock.calls).toEqual([['c1', which, 'small']])
    await user.click(screen.getByRole('button', { name: 'Preview The world' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'World 1.png' }).querySelector('img')).toHaveAttribute('src', 'blob:large'))
    expect(fetchPictureElsewhere).toHaveBeenLastCalledWith('c1', which, 'large')
  })

  it('say that their computer is off, and are asked for again when they are pressed', async () => {
    const user = userEvent.setup()
    fetchPictureElsewhere.mockRejectedValueOnce(new Error('computer_off')).mockResolvedValue(new Blob(['x']))
    render(shown())
    await user.click(await screen.findByRole('button', { name: /The world: the computer that has this picture is off/ }))
    await waitFor(() => expect(screen.getByTestId('picture-elsewhere').querySelector('img')).toBeTruthy())
  })

  it('are not asked for while the message is being written', () => {
    render(shown(true))
    expect(screen.getByTestId('picture-not-here')).toHaveTextContent('The world')
    expect(fetchPictureElsewhere).not.toHaveBeenCalled()
  })

  it('come too when the person attached them there, each by its place among those of its name, and other files say theirs', async () => {
    fetchPictureElsewhere.mockResolvedValue(new Blob(['x']))
    render(<AgentMessage role="user" conversationId="c1" messageId="m2" content="Like this" remoteFiles={['a.png', 'plan.pdf', 'a.png']} />)
    await waitFor(() => expect(screen.getAllByTestId('picture-elsewhere').filter((one) => one.querySelector('img'))).toHaveLength(2))
    expect(fetchPictureElsewhere.mock.calls.map(([, one]) => one)).toEqual([{ message: 'm2', name: 'a.png', nth: 0 }, { message: 'm2', name: 'a.png', nth: 1 }])
    expect(screen.getAllByTestId('remote-file').map((one) => one.textContent)).toEqual([expect.stringContaining('plan.pdf')])
  })
})
