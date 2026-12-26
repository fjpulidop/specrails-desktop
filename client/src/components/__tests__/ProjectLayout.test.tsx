import { describe, expect, it } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { render, screen } from '@testing-library/react'
import { ProjectLayout } from '../ProjectLayout'

describe('ProjectLayout', () => {
  it('scrolls the page of the route, and holds whatever it places', () => {
    render(
      <MemoryRouter initialEntries={['/analytics']}>
        <Routes><Route element={<ProjectLayout />}><Route path="/analytics" element={<p>What was spent</p>} /></Route></Routes>
      </MemoryRouter>,
    )
    const scroller = screen.getByTestId('project-content')
    expect(scroller).toContainElement(screen.getByText('What was spent'))
    // Without it the hidden words of a long table stretch the document, and the window scrolls away from under the app.
    expect(scroller).toHaveClass('relative', 'overflow-auto')
  })
})
