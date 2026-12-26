import { describe, expect, it } from 'vitest'
import { isProviderNetworkFailure, parseTurnFailure, providerOutageOf } from './provider-outage'

describe('provider outage (mirror of Core contract 5.25)', () => {
  it.each([
    "API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)",
    'API Error: Can’t reach the API server — check your internet or DNS (ECONNREFUSED)',
    'API Error: Connection error.',
    'API Error: Request timed out.',
    'API Error: getaddrinfo ENOTFOUND api.anthropic.com',
    'API Error: connect ECONNREFUSED 160.79.104.10:443',
    '[API Error: exception TypeError: fetch failed sending request]',
    'openai.APIConnectionError: Connection error.',
    'openai.APITimeoutError: Request timed out.',
    'stream disconnected before completion: error sending request for url (https://chatgpt.com/backend-api/codex/responses)',
  ])('reads %j as a network outage of the provider', (message) => {
    expect(providerOutageOf(message)).toEqual({ network: true })
  })

  it('reads an overloaded or failing service as an outage that is not the network', () => {
    expect(providerOutageOf('API Error: 529 {"type":"error","error":{"type":"overloaded_error"}}')).toEqual({ network: false })
    expect(providerOutageOf('exceeded retry limit, last status: 503 Service Unavailable')).toEqual({ network: false })
  })

  it.each([
    'Error: connect ECONNREFUSED 127.0.0.1:4173',
    'npm error code ENOTFOUND\nnpm error network request to https://registry.npmjs.org/left-pad failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org',
    'Request timed out',
    'getaddrinfo ENOTFOUND api.example.test',
    'API Error: 429 {"type":"error","error":{"type":"rate_limit_error"}}',
    '',
  ])('never reads %j as a provider outage', (message) => {
    expect(providerOutageOf(message)).toBeNull()
  })

  it('prefers Core\'s typed failure and falls back to the words for older Cores', () => {
    expect(parseTurnFailure({ kind: 'provider_unavailable', network: true, extra: 1 })).toEqual({ kind: 'provider_unavailable', network: true })
    expect(parseTurnFailure({ kind: 'something_new' })).toEqual({ kind: 'something_new', network: false })
    for (const failure of [null, undefined, 'provider_unavailable', {}, { kind: '' }]) expect(parseTurnFailure(failure)).toBeNull()
    expect(isProviderNetworkFailure({ kind: 'provider_unavailable', network: false }, "API Error: Can't reach the API server")).toBe(false)
    expect(isProviderNetworkFailure(undefined, "API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)")).toBe(true)
    expect(isProviderNetworkFailure(null, 'Error: connect ECONNREFUSED 127.0.0.1:4173')).toBe(false)
    // Core knew that it was something else: its program ended, and it wrote about the network while it did.
    expect(isProviderNetworkFailure({ kind: 'exited' }, 'API Error: connect ECONNREFUSED 160.79.104.10:443')).toBe(false)
  })
})
