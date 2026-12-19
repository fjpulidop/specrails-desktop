import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor } from '../../../../test-utils'
import { getPaletteSurface, resetPaletteSurfaces } from '../../../../lib/palette-bridge'

// Every Spec is born from a conversation: "New spec" starts a mission in the board's project.

const h = vi.hoisted(() => ({ activeId: 'proj-A' as string | null }))
vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({
    projects: [], activeProjectId: h.activeId, setActiveProjectId: () => {}, addProject: async () => null, removeProject: async () => {},
    isLoading: false, isSwitchingProject: false, 
  }),
}))
vi.mock('@dnd-kit/core', () => ({ useDroppable: () => ({ isOver: false, setNodeRef: vi.fn() }) }))
vi.mock('@dnd-kit/sortable', () => ({
  SortableContext: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  verticalListSortingStrategy: vi.fn(),
  useSortable: () => ({ attributes: {}, listeners: {}, setNodeRef: vi.fn(), transform: null, transition: undefined, isDragging: false }),
}))
vi.mock('@dnd-kit/utilities', () => ({ CSS: { Transform: { toString: () => '' }, Translate: { toString: () => '' } } }))

const mission = vi.hoisted(() => ({ start: vi.fn() }))
vi.mock('../../../missions/lib/workspace-mission', () => ({ startProjectMission: mission.start }))
const notify = vi.hoisted(() => ({ error: vi.fn() }))
vi.mock('../../../../lib/notify-error', () => ({ notifyError: notify.error }))

import { SpecsBoard } from '../SpecsBoard'

const board = () => render(<SpecsBoard tickets={[]} isLoading={false} onTicketClick={vi.fn()} />)

describe('SpecsBoard: New spec', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    h.activeId = 'proj-A'
    resetPaletteSurfaces()
    mission.start.mockResolvedValue('conv-1')
  })

  it('starts a mission in the board\'s project, with nothing said yet, and opens no dialog', async () => {
    board()
    fireEvent.click(screen.getByTestId('specs-new-spec'))
    expect(mission.start).toHaveBeenCalledTimes(1)
    expect(mission.start).toHaveBeenCalledWith('proj-A', '')
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(notify.error).not.toHaveBeenCalled())
  })

  it('does the same from ⌘↵ and from the palette, whatever mode the palette names', async () => {
    board()
    fireEvent.keyDown(window, { key: 'Enter', metaKey: true })
    await waitFor(() => expect(mission.start).toHaveBeenCalledTimes(1))
    await act(async () => { getPaletteSurface('specs')!.openNewSpec('explore') })
    expect(mission.start).toHaveBeenCalledTimes(2)
    expect(mission.start.mock.calls).toEqual([['proj-A', ''], ['proj-A', '']])
  })

  it('does not start a second mission while the first one is still being created', async () => {
    let created!: (id: string) => void
    mission.start.mockReturnValueOnce(new Promise<string>((resolve) => { created = resolve }))
    board()
    fireEvent.click(screen.getByTestId('specs-new-spec'))
    fireEvent.click(screen.getByTestId('specs-new-spec'))
    expect(mission.start).toHaveBeenCalledTimes(1)
    await act(async () => { created('conv-1') })
    fireEvent.click(screen.getByTestId('specs-new-spec'))
    expect(mission.start).toHaveBeenCalledTimes(2)
  })

  it('says so when the mission could not be started, with the reason', async () => {
    mission.start.mockRejectedValueOnce(new Error('The server refused.'))
    board()
    fireEvent.click(screen.getByTestId('specs-new-spec'))
    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    expect(notify.error.mock.calls[0]![1]).toEqual({ detail: 'The server refused.' })
  })

  it('does nothing without a project', () => {
    h.activeId = null
    board()
    fireEvent.click(screen.getByTestId('specs-new-spec'))
    expect(mission.start).not.toHaveBeenCalled()
  })
})
