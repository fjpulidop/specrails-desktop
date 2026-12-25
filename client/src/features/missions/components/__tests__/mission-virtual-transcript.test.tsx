import { afterEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { AgentMessage } from '../../lib/agent-api'
import { createFollowEnd } from '../../lib/follow-end'
import { transcriptItems, type TranscriptItem } from '../../lib/transcript-list'
import { EMPTY_LIVE } from '../../lib/live-store'
import { MissionVirtualTranscript } from '../MissionVirtualTranscript'

const itemsOf = (count: number): TranscriptItem[] => transcriptItems('c1', Array.from({ length: count }, (_, i): AgentMessage => ({
  id: `m${i}`, conversation_id: 'c1', role: i % 2 ? 'assistant' : 'user', content: `message ${i}`, created_at: '2026-12-01T10:00:00.000Z',
})), EMPTY_LIVE)

let scroll: HTMLElement
function draw(items: TranscriptItem[], renderItem = ({ key }: TranscriptItem): React.ReactNode => <p>row {key}</p>, leftAt: number | null = null, conversationId = 'c1') {
  scroll = document.createElement('div')
  document.body.appendChild(scroll)
  return render(<MissionVirtualTranscript conversationId={conversationId} items={items} renderItem={renderItem} scrollRef={{ current: scroll }} follow={createFollowEnd()} leftAt={leftAt} />, { container: scroll })
}
const mounted = () => [...screen.getByTestId('mission-virtual-transcript').querySelectorAll<HTMLElement>('[data-index]')]
afterEach(() => { scroll.remove() })

describe('the older rows of a long mission', () => {
  it('mounts only the ones that are near what is seen, the newest first', () => {
    draw(itemsOf(5000))
    expect(mounted().length).toBeGreaterThan(0)
    expect(mounted().length).toBeLessThan(40)
    expect(screen.getByText('row m4999')).toBeInTheDocument()
    expect(screen.queryByText('row m0')).not.toBeInTheDocument()
  })

  it('opens where it was left', () => {
    draw(itemsOf(5000), undefined, 0, 'left-at-the-top')
    expect(screen.getByText('row m0')).toBeInTheDocument()
    expect(screen.queryByText('row m4999')).not.toBeInTheDocument()
  })

  it('gives a row that renders nothing no room', () => {
    draw(itemsOf(3), ({ key }) => (key === 'm1' ? null : <p>row {key}</p>))
    const at = mounted().map((row) => Number(/translateY\((.+)px\)/.exec(row.style.transform)![1]))
    expect(at).toHaveLength(3)
    expect(at[1]).toBeGreaterThan(at[0])
    expect(at[2]).toBe(at[1])
  })
})
