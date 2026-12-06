import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { MissionSplitDivider } from '../MissionSplitDivider'

const props = {
  id: 'd1',
  ratio: 0.5,
  min: 0.2,
  max: 0.8,
  label: 'Resize',
  begin: () => null,
  onKeyboard: () => {},
  onEqualize: () => {},
}

it('runs a vertical divider that reaches the bottom on through the status bar band', () => {
  render(<MissionSplitDivider {...props} direction="row" box={{ x: 0, y: 0, width: 1, height: 1 }} />)
  expect(screen.getByTestId('split-divider-tail')).toHaveClass('fixed', 'bottom-0', 'w-px')
})

it('stops a divider that ends above the bottom, and every horizontal one, at its own edge', () => {
  const { unmount } = render(<MissionSplitDivider {...props} direction="row" box={{ x: 0, y: 0, width: 1, height: 0.5 }} />)
  expect(screen.queryByTestId('split-divider-tail')).not.toBeInTheDocument()
  unmount()
  render(<MissionSplitDivider {...props} direction="column" box={{ x: 0, y: 0, width: 1, height: 1 }} />)
  expect(screen.queryByTestId('split-divider-tail')).not.toBeInTheDocument()
})
