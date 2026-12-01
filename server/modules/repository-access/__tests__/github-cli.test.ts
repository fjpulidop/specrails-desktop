import { describe, expect, it, vi } from 'vitest'
import { createGithubCliPort, type GhRunner } from '../adapters/github-cli'
import { GithubUnavailableError } from '../ports'

const target = { owner: 'acme', repo: 'api' }

describe('createGithubCliPort', () => {
  it('reads the login and organizations once and caches them', async () => {
    const run = vi.fn<GhRunner>(async (args) => (args[1] === 'user' ? 'jdoe\n' : 'acme\nacme-labs\n'))
    let now = 0
    const github = createGithubCliPort({ run, now: () => now })
    await expect(github.identity()).resolves.toEqual({ login: 'jdoe', organizations: ['acme', 'acme-labs'] })
    await github.identity()
    expect(run).toHaveBeenCalledTimes(2)
    now = 11 * 60_000
    await github.identity()
    expect(run).toHaveBeenCalledTimes(4)
  })

  it('caches a failure for a minute', async () => {
    const run = vi.fn<GhRunner>(async () => { throw new Error('gh: command not found') })
    let now = 0
    const github = createGithubCliPort({ run, now: () => now })
    await expect(github.identity()).resolves.toBeNull()
    await github.identity()
    expect(run).toHaveBeenCalledTimes(1)
    now = 61_000
    await github.identity()
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('reads visibility through the CLI', async () => {
    const github = createGithubCliPort({ run: async () => 'internal\n' })
    await expect(github.visibility(target)).resolves.toBe('internal')
  })

  it('maps a 404 from the CLI to not_found', async () => {
    const run: GhRunner = async () => { throw Object.assign(new Error('failed'), { stderr: 'gh: Not Found (HTTP 404)' }) }
    await expect(createGithubCliPort({ run }).visibility(target)).resolves.toBe('not_found')
  })

  it('falls back to anonymous REST without the CLI', async () => {
    const run: GhRunner = async () => { throw new Error('ENOENT') }
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ private: false, visibility: 'public' }), { status: 200 }))
    await expect(createGithubCliPort({ run, fetchImpl: fetchImpl as unknown as typeof fetch }).visibility(target)).resolves.toBe('public')
    const notFound = vi.fn(async () => new Response('{}', { status: 404 }))
    await expect(createGithubCliPort({ run, fetchImpl: notFound as unknown as typeof fetch }).visibility(target)).resolves.toBe('not_found')
    const offline = vi.fn(async () => { throw new Error('offline') })
    await expect(createGithubCliPort({ run, fetchImpl: offline as unknown as typeof fetch }).visibility(target)).resolves.toBe('unknown')
  })

  it('searches with one --owner per owner and maps rows', async () => {
    const run = vi.fn<GhRunner>(async () => JSON.stringify([
      { fullName: 'acme/api', description: 'Payments', visibility: 'PRIVATE', url: 'https://github.com/acme/api', updatedAt: '2026-11-30T00:00:00Z', isArchived: false },
      { fullName: '', url: '' },
    ]))
    const rows = await createGithubCliPort({ run }).search('payments', ['jdoe', 'acme'], 5)
    expect(run.mock.calls[0][0]).toEqual(['search', 'repos', 'payments', '--limit', '5', '--json', 'fullName,description,visibility,url,updatedAt,isArchived', '--owner', 'jdoe', '--owner', 'acme'])
    expect(rows).toEqual([{ fullName: 'acme/api', description: 'Payments', visibility: 'private', url: 'https://github.com/acme/api', updatedAt: '2026-11-30T00:00:00Z', archived: false }])
  })

  it('reports an unavailable CLI on search', async () => {
    const run: GhRunner = async () => { throw new Error('not logged in') }
    await expect(createGithubCliPort({ run }).search('x', null, 5)).rejects.toBeInstanceOf(GithubUnavailableError)
  })
})
