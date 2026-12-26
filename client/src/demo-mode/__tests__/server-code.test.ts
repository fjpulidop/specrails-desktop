import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installDemoFetchInterceptor } from '../demo-api'
import { demoServer } from '../world/demo-server'
import { missionWorld } from '../world/mission-world'
import { DEMO_PROJECT } from '../world/project'
import { sceneFor } from '../world/scenes'

const original = window.fetch
const project = `/api/projects/${DEMO_PROJECT.id}`
const get = async <T = Record<string, never>>(path: string): Promise<{ status: number; body: T }> => {
  const response = await fetch(path)
  return { status: response.status, body: await response.json() as T }
}

describe('what the server\'s own code answers in the demo', () => {
  beforeEach(() => { installDemoFetchInterceptor(); demoServer.open(sceneFor('analytics', 'en'), { pace: 0 }) })
  afterEach(() => { missionWorld.reset(); window.fetch = original })

  it('has the pages of the documentation in the language that is asked for, and finds in them', async () => {
    interface Guide { categories: Array<{ slug: string; name: string; docs: Array<{ slug: string; title: string }> }> }
    const english = (await get<Guide>('/api/docs/?lang=en')).body.categories, spanish = (await get<Guide>('/api/docs/?lang=es')).body.categories
    expect(english[0]).toMatchObject({ slug: 'getting-started', name: 'Getting started' })
    expect(spanish.map(({ slug }) => slug)).toEqual(english.map(({ slug }) => slug))
    expect(spanish[0]!.name).toBe('Primeros pasos')

    const { slug, docs } = spanish[0]!, page = await get<{ title: string; content: string }>(`/api/docs/${slug}/${docs[0]!.slug}?lang=es`)
    expect(page.body.content).toContain(docs[0]!.title)
    const word = docs[0]!.title.split(' ').pop()!
    expect((await get<{ results: Array<{ title: string }> }>(`/api/docs/search?lang=es&q=${encodeURIComponent(word)}`)).body.results.length).toBeGreaterThan(0)
  })

  it('refuses a page that the documentation does not have', async () => {
    expect((await get('/api/docs/getting-started/nothing?lang=en')).status).toBe(404)
  })

  it('says what the work of a project would have cost on another model, from what it recorded', async () => {
    type Overview = ReturnType<typeof import('../../../../server/modules/accounting/runtime/what-if').computeWhatIf>
    const { sources, unattributed, result } = (await get<Overview>(`${project}/budget/what-if?days=30`)).body
    expect(result).toBeNull()
    expect(unattributed.invocations).toBe(0)
    const { provider, model, invocations, recordedUsd } = sources[0]!
    const compared = (await get<Overview>(`${project}/budget/what-if?days=30&from=${provider}:${model}&to=claude:claude-haiku-5-5`)).body.result!
    expect(compared).toMatchObject({ invocations, repriced: invocations, noPricing: null, recordedUsd })
    // What it cost is what the app's own rate card says of its tokens.
    expect(compared.estimateCurrentUsd).toBeCloseTo(recordedUsd!, 0)
    expect(compared.estimateWhatIfUsd!).toBeLessThan(compared.estimateCurrentUsd!)
  })
})
