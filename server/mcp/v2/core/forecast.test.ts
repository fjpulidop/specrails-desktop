import { describe, expect, it } from 'vitest'
import { McpApiError } from '../../tools/types'
import { turnCostBand } from './forecast'
import { typedApiError } from './loopback'

describe('core forecasts', () => {
  it('bands past billed turns: min or median to max, unknown below the sample floor', () => {
    expect(turnCostBand([0.3, 0.1, null, 0.2])).toEqual([0.1, 0.3])
    expect(turnCostBand([0.5, 0.1, 0.2, 0.4], { low: 'median', minSamples: 3 })).toEqual([0.4, 0.5])
    expect(turnCostBand([0.1, 0.2], { minSamples: 3 })).toBeNull()
    expect(turnCostBand([-1, Number.NaN, 0.2])).toBeNull()
  })
})

describe('core loopback', () => {
  it('turns a route refusal into a typed v2 error with the route text', () => {
    const err = typedApiError(new McpApiError('HTTP 409', 409, { error: 'rail_busy', detail: 'The rail has a run.' }))
    expect(err).toMatchObject({ code: 'conflict', message: 'rail_busy: The rail has a run.' })
    expect(typedApiError(new McpApiError('HTTP 503', 503, null))).toMatchObject({ code: 'provider_unavailable', extra: { retryable: true } })
  })

  it('keeps the reasons and the next step of a refusal (a save refused for open questions said nothing of them)', () => {
    const err = typedApiError(new McpApiError('HTTP 409', 409, { error: 'not-sufficient', detail: 'The Intent cannot be saved yet.', details: ['3 open questions are neither answered nor delegated.'], action: 'Answer or delegate them.' }))
    expect(err).toMatchObject({ code: 'conflict', message: 'not-sufficient: The Intent cannot be saved yet. 3 open questions are neither answered nor delegated. Answer or delegate them.' })
  })
})
