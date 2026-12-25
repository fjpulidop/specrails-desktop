import { act, useState } from 'react'
import { createPortal } from 'react-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '../../../test-utils'
import userEvent from '@testing-library/user-event'
import { GuidedTour } from '../components/GuidedTour'
import { readTours, tourRunning, type TourId } from '../lib/tour-model'
import { replayTour } from '../../../lib/onboarding-events'
import { resetStartupQueueForTests, startupQueue } from '../../../lib/startup-queue'

vi.mock('../components/SampleProjectEntry', () => ({ SampleProjectEntry: () => { const [open, setOpen] = useState(false); return <><button type="button" onClick={() => setOpen(true)}>Sample</button>{open && createPortal(<div role="dialog">Create the sample</div>, document.body)}</> } }))

const props: { hasProjects: boolean; boardShown?: boolean; guided?: boolean; onAddProject: () => void; onOpenBoard: () => void; onReplay: () => void } = { hasProjects: true, onAddProject: vi.fn(), onOpenBoard: vi.fn(), onReplay: vi.fn() }
const tour = (surface: TourId | null, over: Partial<typeof props> = {}) => <GuidedTour surface={surface} {...props} {...over} />
const step = () => screen.getByTestId('guided-tour').dataset.step

/** Puts targets on screen. */
function show(...html: string[]) {
  const host = document.createElement('div')
  host.innerHTML = html.join('')
  for (const el of host.querySelectorAll('*')) el.getBoundingClientRect = () => ({ top: 10, left: 10, width: 50, height: 20 } as DOMRect)
  document.body.append(host)
}
const COMPOSER = '<div data-testid="agent-composer-box"></div>'
const SWITCH = '<div data-testid="ui-mode-switch"></div>'
const SPECS = '<div data-tour="specs-list"></div>'

function cleanLaunch() {
  startupQueue.report('crash', false)
  startupQueue.report('resume', false)
}

beforeEach(() => {
  localStorage.clear()
  resetStartupQueueForTests()
  vi.clearAllMocks()
})
afterEach(() => { document.body.innerHTML = '' })

describe('GuidedTour', () => {
  it('starts in Mission on a clean first launch and ends on the way to the Board', async () => {
    const user = userEvent.setup()
    show(COMPOSER, SWITCH)
    cleanLaunch()
    render(tour('mission'))
    expect(step()).toBe('welcome')
    await user.click(screen.getByRole('button', { name: 'Show me around' }))
    expect(step()).toBe('beyond')
    await user.click(screen.getByTestId('tour-next'))
    expect(step()).toBe('composer')
    expect(screen.getByTestId('tour-highlight')).toBeInTheDocument()
    // Everything in between is off screen here: it goes straight to the last step.
    await user.click(screen.getByTestId('tour-next'))
    expect(step()).toBe('modes')
    await user.click(screen.getByTestId('tour-open-board'))
    expect(props.onOpenBoard).toHaveBeenCalledOnce()
    expect(screen.queryByTestId('guided-tour')).not.toBeInTheDocument()
    expect(readTours()).toMatchObject({ mission: { done: true }, board: { done: false } })
  })

  it('tours the Board only once it is on screen, and leaves Mission where it was', async () => {
    const user = userEvent.setup()
    show(COMPOSER, SPECS)
    cleanLaunch()
    const { rerender } = render(tour('mission'))
    await user.click(screen.getByTestId('tour-next'))
    await user.click(screen.getByTestId('tour-next'))
    rerender(tour('board'))
    expect(screen.getByTestId('guided-tour')).toHaveAttribute('data-tour-id', 'board')
    expect(step()).toBe('specs')
    await user.click(screen.getByTestId('tour-done'))
    expect(screen.queryByTestId('guided-tour')).not.toBeInTheDocument()
    rerender(tour('mission'))
    expect(step()).toBe('composer')
  })

  it('shows what Specrails adds to a CLI in one optional stop that never blocks', async () => {
    const user = userEvent.setup()
    show(COMPOSER)
    cleanLaunch()
    render(tour('mission'))
    await user.click(screen.getByTestId('tour-next'))
    expect(step()).toBe('beyond')
    expect(screen.getByRole('heading', { name: 'What Specrails adds to your CLI' })).toBeInTheDocument()
    const items = screen.getByTestId('tour-differentiators')
    for (const name of ['Isolated, parallel work', 'Builds alone overnight', 'On your phone', 'Delivered as a PR']) expect(items).toHaveTextContent(name)
    // Nothing to do here: Next moves on, Back returns, and Skip ends the tour.
    expect(screen.getByTestId('tour-back')).toBeInTheDocument()
    await user.click(screen.getByTestId('tour-skip'))
    expect(screen.queryByTestId('guided-tour')).not.toBeInTheDocument()
    expect(readTours().mission.done).toBe(true)
  })

  it('ends without offering the Board while the guided interface has not shown it yet', async () => {
    const user = userEvent.setup()
    show(COMPOSER, '<div data-testid="workspace-sidebar-panel"></div>')
    cleanLaunch()
    render(tour('mission', { boardShown: false, guided: true }))
    await user.click(screen.getByTestId('tour-next'))
    await user.click(screen.getByTestId('tour-next'))
    expect(step()).toBe('composer')
    await user.click(screen.getByTestId('tour-next'))
    expect(step()).toBe('panel')
    // Guided: the panel's jobs and specs come later, and the copy says so.
    expect(screen.getByTestId('guided-tour')).toHaveTextContent('Specs and rails join it once you have them.')
    expect(screen.queryByTestId('tour-open-board')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('tour-done'))
    expect(props.onOpenBoard).not.toHaveBeenCalled()
  })

  it('is skipped by its close button or Escape, for good', async () => {
    const user = userEvent.setup()
    cleanLaunch()
    const { unmount } = render(tour('mission'))
    screen.getByTestId('tour-close').focus()
    await user.keyboard('{Escape}')
    expect(screen.queryByTestId('guided-tour')).not.toBeInTheDocument()
    unmount()
    render(tour('mission'))
    expect(screen.queryByTestId('guided-tour')).not.toBeInTheDocument()
  })

  it('never blocks the app, and steps aside while a dialog is open', () => {
    vi.useFakeTimers()
    try {
      cleanLaunch()
      render(tour('mission'))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      show('<div role="dialog"></div>')
      act(() => { vi.advanceTimersByTime(300) })
      expect(screen.getByTestId('guided-tour')).not.toBeVisible()
      expect(screen.queryByTestId('tour-highlight')).not.toBeInTheDocument()
      document.querySelector('[role="dialog"]')!.remove()
      act(() => { vi.advanceTimersByTime(300) })
      expect(screen.getByTestId('guided-tour')).toBeVisible()
    } finally { vi.useRealTimers() }
  })

  it('keeps open the dialog of the sample project, which is opened from its own card', () => {
    vi.useFakeTimers()
    try {
      localStorage.setItem('specrails-desktop:onboarding:tours', JSON.stringify({ mission: { step: 5, done: false } }))
      cleanLaunch()
      const { unmount } = render(tour('mission', { hasProjects: false }))
      expect(step()).toBe('projects')
      act(() => { screen.getByRole('button', { name: 'Sample' }).click() })
      act(() => { vi.advanceTimersByTime(1000) })
      expect(screen.getByRole('dialog')).toHaveTextContent('Create the sample')
      expect(screen.getByTestId('guided-tour')).not.toBeVisible()
      unmount()
    } finally { vi.useRealTimers() }
  })

  it('waits for a clean launch', () => {
    startupQueue.report('crash', true)
    startupQueue.report('resume', false)
    render(tour('mission'))
    expect(screen.queryByTestId('guided-tour')).not.toBeInTheDocument()
    expect(readTours().mission.done).toBe(false)
  })

  it('replays from the start, whatever the launch was', async () => {
    localStorage.setItem('specrails-desktop:onboarding-dismissed', 'true')
    startupQueue.report('crash', true)
    render(tour('mission'))
    expect(screen.queryByTestId('guided-tour')).not.toBeInTheDocument()
    act(() => { replayTour() })
    expect(step()).toBe('welcome')
    expect(props.onReplay).toHaveBeenCalledOnce()
  })

  it('offers a first project when there is none', async () => {
    const user = userEvent.setup()
    show('<div data-tour="sidebar-projects"></div>')
    cleanLaunch()
    render(tour('mission', { hasProjects: false }))
    await user.click(screen.getByTestId('tour-next'))
    await user.click(screen.getByTestId('tour-next'))
    expect(step()).toBe('projects')
    await user.click(screen.getByTestId('tour-add-project'))
    expect(props.onAddProject).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Sample' })).toBeInTheDocument()
  })

  it('counts as running while it is about to start, so nothing shows under its first card', () => {
    const { unmount, rerender } = render(tour('mission'))
    expect(screen.queryByTestId('guided-tour')).not.toBeInTheDocument()
    expect(tourRunning.get()).toBe(true)
    // Nothing to tour here: nothing waits for it.
    rerender(tour(null))
    expect(tourRunning.get()).toBe(false)
    unmount()
  })

  it('tells the sample guide to wait while it is on screen', () => {
    cleanLaunch()
    const { unmount } = render(tour('mission'))
    expect(tourRunning.get()).toBe(true)
    unmount()
    expect(tourRunning.get()).toBe(false)
  })
})
