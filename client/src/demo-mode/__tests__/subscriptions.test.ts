import { describe, expect, it } from 'vitest'
import { isUsageSnapshot } from '../../features/subscription-usage/lib/types'
import { demoSubscriptionUsage } from '../world/subscriptions'

describe('the subscriptions of the demo', () => {
  it('are what the status bar accepts', () => {
    expect(isUsageSnapshot(demoSubscriptionUsage())).toBe(true)
  })
})
