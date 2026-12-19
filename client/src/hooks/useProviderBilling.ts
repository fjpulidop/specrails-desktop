import { useEffect, useState } from 'react'
import { fetchUsageSnapshot, isMeteredBilled, isPlanBilled } from '../lib/provider-billing'

/**
 * Whether `provider` is billed through a subscription plan, or positively
 * metered. `ready` is false until the machine's usage snapshot has answered.
 * Only `metered` licenses a dollar figure.
 */
export function useProviderBilling(provider: string | null): { ready: boolean; plan: boolean; metered: boolean } {
  const [state, setState] = useState<{ ready: boolean; snapshot: unknown }>(() => {
    const source = fetchUsageSnapshot()
    return { ready: source.fresh !== null, snapshot: source.fresh }
  })

  useEffect(() => {
    const source = fetchUsageSnapshot()
    if (source.fresh) { setState({ ready: true, snapshot: source.fresh }); return }
    let cancelled = false
    // An unreadable snapshot is "unknown": no dollar figure.
    void source.load().then((snapshot) => { if (!cancelled) setState({ ready: true, snapshot }) })
    return () => { cancelled = true }
  }, [])

  return { ready: state.ready, plan: provider ? isPlanBilled(state.snapshot, provider) : false, metered: provider ? isMeteredBilled(state.snapshot, provider) : false }
}
